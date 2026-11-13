/**
 * Rute `/afkir-kb` — DKDS / Afkir kayu bulat (backend `afkir_kb.rs`, migrasi 0064).
 * Satu dokumen memuat banyak batang LHP utuh atau potongan bucking; batang/potongan itu berstatus
 * AFKIR sehingga keluar dari stok dan tidak bisa dijual. Menghapus dokumen mengembalikannya ke AKTIF.
 * Input ikut alur persetujuan modul "LHP & Stok" bila diaktifkan superadmin.
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, RefreshCw, Trash2, Eye, Search, Ban } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { menungguPersetujuan } from '../utils/api'
import Spinner, { Modal } from '../components/Spinner'
import TabelAtribut, { type Kolom } from '../components/TabelAtribut'
import KpiStrip from '../components/KpiStrip'
import { useConfirm } from '../components/ConfirmModal'
import { usePitaHalaman } from '../components/PitaPerintah'
import { useStatusHalaman } from '../components/BarStatus'
import { useAuth } from '../hooks/useAuth'
import { fmtTgl, fmtVol, fmtInt, fmtDiam } from '../utils/fmt'
import type { Rec } from '../types/data'

interface DokAfkir {
  id: number; jenis_dokumen: 'DKDS' | 'AFKIR'; no_dokumen: string; tanggal: string; kode_tpk?: string
  penerima?: string; tujuan?: string; alat_angkut?: string; jenis_kendaraan?: string; identitas_alat_angkut?: string
  nama_driver?: string; alasan?: string; keterangan?: string; created_by?: string; batang: number; volume_m3: number
}

const JENIS_LABEL = { DKDS: 'DKDS', AFKIR: 'Afkir Kayu' }

export default function AfkirKbPage() {
  const { hasRole, user } = useAuth()
  const operator = hasRole('operator')
  // hapus = edit_required: operator & superadmin (admin supervisor, bukan penyunting)
  const bolehHapus = user?.role === 'operator' || user?.role === 'superadmin'
  const [tahun, setTahun] = useState(String(new Date().getFullYear()))
  const [jenis, setJenis] = useState('')
  const [rows, setRows] = useState<DokAfkir[]>([])
  const [memuat, setMemuat] = useState(true)
  const [form, setForm] = useState(false)
  const [lihat, setLihat] = useState<number | null>(null)
  const konfirmasi = useConfirm()

  const muat = useCallback(() => {
    setMemuat(true)
    api.get<{ data: DokAfkir[] }>('/afkir-kb', { params: { tahun: tahun || 0, jenis }, silent: true })
      .then(r => setRows(r.data.data)).catch(e => toast.error(e.response?.data?.error || 'Gagal memuat'))
      .finally(() => setMemuat(false))
  }, [tahun, jenis])
  useEffect(() => { muat() }, [muat])

  const hapus = async (r: DokAfkir) => {
    if (!await konfirmasi({ title: `Hapus ${JENIS_LABEL[r.jenis_dokumen]} ${r.no_dokumen}?`, message: `${r.batang} batang dikembalikan ke stok aktif.`, confirmText: 'Hapus', variant: 'danger' })) return
    const res = await api.delete(`/afkir-kb/${r.id}`)
    if (!menungguPersetujuan(res)) toast.success('Dokumen dihapus, batang kembali ke stok')
    muat()
  }

  usePitaHalaman([
    { label: 'Dokumen',
      utama: operator && { ikon: Plus, teks: 'Buat DKDS / Afkir', aksi: () => setForm(true) },
      kecil: [{ ikon: RefreshCw, teks: 'Muat ulang', aksi: muat }] },
  ], [operator, muat])
  const total = rows.reduce((a, r) => a + (r.volume_m3 || 0), 0)
  const btg = rows.reduce((a, r) => a + (r.batang || 0), 0)
  useStatusHalaman(`${rows.length} dokumen · ${fmtInt(btg)} batang · ${fmtVol(total)} m³`, [rows.length, btg, total])

  const kolom: (Kolom<DokAfkir> | false)[] = [
    { kunci: 'jenis_dokumen', label: 'Jenis', lebar: 90, render: r => <span className={`badge ${r.jenis_dokumen === 'DKDS' ? 'badge-blue' : 'badge-amber'}`}>{JENIS_LABEL[r.jenis_dokumen]}</span> },
    { kunci: 'no_dokumen', label: 'No. Dokumen', lebar: 150 },
    { kunci: 'tanggal', label: 'Tanggal', lebar: 100, format: v => fmtTgl(v) },
    { kunci: 'kode_tpk', label: 'TPK', lebar: 100 },
    { kunci: 'batang', label: 'Batang', lebar: 70, num: true, jumlah: true },
    { kunci: 'volume_m3', label: 'Volume (m³)', lebar: 100, num: true, jumlah: true, format: v => fmtVol(v) },
    { kunci: 'alasan', label: 'Alasan', lebar: 180 },
    { kunci: 'penerima', label: 'Penerima', lebar: 140 },
    { kunci: 'tujuan', label: 'Tujuan', lebar: 140 },
    { kunci: 'jenis_kendaraan', label: 'Kendaraan', lebar: 110 },
    { kunci: 'identitas_alat_angkut', label: 'Identitas Alat Angkut', lebar: 140 },
    { kunci: 'nama_driver', label: 'Pengemudi', lebar: 120 },
    { kunci: 'id', label: '', lebar: 80, urut: false, salin: false, render: r => (
      <span className="flex gap-1">
        <button className="btn btn-secondary btn-sm" title="Rincian" onClick={() => setLihat(r.id)}><Eye size={13} /></button>
        {bolehHapus &&
          <button className="btn btn-secondary btn-sm" title="Hapus" onClick={() => hapus(r)}><Trash2 size={13} /></button>}
      </span>
    ) },
  ]

  return (
    <div className="page-enter space-y-3 p-3">
      <KpiStrip items={[
        { label: 'Dokumen', nilai: fmtInt(rows.length) },
        { label: 'DKDS', nilai: fmtInt(rows.filter(r => r.jenis_dokumen === 'DKDS').length) },
        { label: 'Afkir', nilai: fmtInt(rows.filter(r => r.jenis_dokumen === 'AFKIR').length) },
        { label: 'Batang', nilai: fmtInt(btg) },
        { label: 'Volume (m³)', nilai: fmtVol(total) },
      ]} />
      <div className="bf flex gap-2 items-center flex-wrap">
        <select className="input text-xs w-auto" value={tahun} onChange={e => setTahun(e.target.value)}>
          <option value="">Semua tahun</option>
          {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i).map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <select className="input text-xs w-auto" value={jenis} onChange={e => setJenis(e.target.value)}>
          <option value="">DKDS & Afkir</option>
          <option value="DKDS">DKDS</option>
          <option value="AFKIR">Afkir Kayu</option>
        </select>
        {operator && <button className="btn btn-primary btn-sm md:hidden" onClick={() => setForm(true)}><Plus size={13} /> Buat</button>}
      </div>
      <TabelAtribut<DokAfkir> judul="DKDS / Afkir Kayu Bulat" kolom={kolom} baris={rows} memuat={memuat} onKlikGanda={r => setLihat(r.id)} />
      {form && <FormAfkir onClose={() => setForm(false)} onSimpan={() => { setForm(false); muat() }} />}
      {lihat && <DetailAfkir id={lihat} onClose={() => setLihat(null)} />}
    </div>
  )
}

function FormAfkir({ onClose, onSimpan }: { onClose: () => void; onSimpan: () => void }) {
  const [f, setF] = useState({
    jenis_dokumen: 'AFKIR', no_dokumen: '', tanggal: new Date().toISOString().slice(0, 10), kode_tpk: '',
    penerima: '', tujuan: '', alat_angkut: '', jenis_kendaraan: '', identitas_alat_angkut: '', nama_driver: '',
    alasan: '', keterangan: '',
  })
  const [ids, setIds] = useState('')
  const [cek, setCek] = useState<{ valid: Rec[]; invalid: Rec[]; volume_m3: number } | null>(null)
  const [tpk, setTpk] = useState<Rec[]>([])
  const [sibuk, setSibuk] = useState('')
  useEffect(() => { api.get('/master/tpk', { silent: true }).then(r => setTpk(r.data || [])).catch(() => {}) }, [])
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }))
  const daftarId = ids.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean)

  const periksa = async () => {
    setSibuk('cek')
    try { const { data } = await api.post('/afkir-kb/resolve', { ids: daftarId }); setCek(data) }
    finally { setSibuk('') }
  }
  const simpan = async () => {
    if (!f.no_dokumen.trim()) return toast.error('No. dokumen wajib diisi')
    setSibuk('simpan')
    try {
      const res = await api.post('/afkir-kb', { ...f, ids: daftarId })
      if (!menungguPersetujuan(res)) toast.success(`${res.data.batang} batang dicatat ${f.jenis_dokumen === 'DKDS' ? 'DKDS' : 'afkir'}`)
      onSimpan()
    } catch (e) {
      if (e.response?.data?.invalid) setCek({ valid: [], invalid: e.response.data.invalid, volume_m3: 0 })
    } finally { setSibuk('') }
  }
  const dkds = f.jenis_dokumen === 'DKDS'
  const Isian = ({ k, label, w = '' }: { k: keyof typeof f; label: string; w?: string }) => (
    <label className={`text-xs ${w}`}>{label}<input className="input w-full" value={f[k]} onChange={set(k)} /></label>
  )
  return (
    <Modal open onClose={onClose} title="Buat DKDS / Afkir Kayu Bulat" width="max-w-4xl">
      <div className="space-y-3 text-xs">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <label className="text-xs">Jenis dokumen
            <select className="input w-full" value={f.jenis_dokumen} onChange={set('jenis_dokumen')}>
              <option value="AFKIR">Afkir Kayu (rusak/tidak layak)</option>
              <option value="DKDS">DKDS</option>
            </select>
          </label>
          {Isian({ k: 'no_dokumen', label: 'No. Dokumen *' })}
          <label className="text-xs">Tanggal *<input type="date" className="input w-full" value={f.tanggal} onChange={set('tanggal')} /></label>
          <label className="text-xs">TPK
            <select className="input w-full" value={f.kode_tpk} onChange={set('kode_tpk')}>
              <option value="">(ikut TPK batang)</option>
              {tpk.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk || t.kode_tpk}</option>)}
            </select>
          </label>
          {Isian({ k: 'alasan', label: dkds ? 'Keterangan DKDS' : 'Alasan afkir', w: 'col-span-2' })}
          {Isian({ k: 'penerima', label: 'Penerima' })}
          {Isian({ k: 'tujuan', label: 'Tujuan' })}
          {Isian({ k: 'alat_angkut', label: 'Alat angkut' })}
          {Isian({ k: 'jenis_kendaraan', label: 'Jenis kendaraan' })}
          {Isian({ k: 'identitas_alat_angkut', label: 'Identitas alat angkut (No. Pol)' })}
          {Isian({ k: 'nama_driver', label: 'Nama pengemudi' })}
          {Isian({ k: 'keterangan', label: 'Keterangan', w: 'col-span-2 md:col-span-4' })}
        </div>
        <label className="block">ID batang / potongan / barcode (pisahkan baris, koma, atau spasi)
          <textarea className="input w-full font-mono" rows={5} value={ids} onChange={e => { setIds(e.target.value); setCek(null) }} />
        </label>
        <div className="flex gap-2 items-center">
          <button className="btn btn-secondary" onClick={periksa} disabled={!daftarId.length || !!sibuk}>
            {sibuk === 'cek' ? <Spinner size={13} /> : <Search size={13} />} Periksa {daftarId.length} ID
          </button>
          {cek && <span><b>{cek.valid.length}</b> siap · {fmtVol(cek.volume_m3)} m³{cek.invalid.length > 0 && <span style={{ color: 'var(--c-danger)' }}> · {cek.invalid.length} ditolak</span>}</span>}
        </div>
        {cek && cek.invalid.length > 0 && (
          <div className="border rounded p-2 space-y-0.5" style={{ borderColor: 'var(--c-danger)' }}>
            {cek.invalid.map((x, i) => <div key={i} className="flex items-center gap-1"><Ban size={11} /> <span className="font-mono">{x.id}</span>: {x.alasan}</div>)}
          </div>
        )}
        {cek && cek.valid.length > 0 && (
          <div className="max-h-56 overflow-auto border rounded" style={{ borderColor: 'var(--c-border)' }}>
            <table className="tbl"><thead><tr><th>ID</th><th>Potongan</th><th>No. LHP</th><th>Jenis</th><th className="num">Diameter</th><th className="num">Volume (m³)</th></tr></thead>
              <tbody>{cek.valid.map(v => (
                <tr key={`${v.id_kayu}-${v.is_bucking}`}><td className="font-mono">{v.id_kayu}</td><td>{v.is_bucking ? 'Ya' : ''}</td><td>{v.no_lhp}</td>
                  <td>{v.jenis}</td><td className="num">{fmtDiam(v.diameter_rata_cm)}</td><td className="num">{fmtVol(v.volume_m3)}</td></tr>
              ))}</tbody></table>
          </div>
        )}
        <div className="flex justify-end gap-2 border-t pt-2" style={{ borderColor: 'var(--c-border)' }}>
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={simpan} disabled={!!sibuk || !daftarId.length}>
            {sibuk === 'simpan' ? <Spinner size={13} /> : <Plus size={13} />} Simpan
          </button>
        </div>
      </div>
    </Modal>
  )
}

function DetailAfkir({ id, onClose }: { id: number; onClose: () => void }) {
  const [d, setD] = useState<{ data: Rec; batang: Rec[] } | null>(null)
  useEffect(() => { api.get(`/afkir-kb/${id}`).then(r => setD(r.data)).catch(() => onClose()) }, [id, onClose])
  const h = d?.data
  return (
    <Modal open onClose={onClose} title={h ? `${JENIS_LABEL[h.jenis_dokumen as 'DKDS' | 'AFKIR']} ${h.no_dokumen}` : 'Rincian'} width="max-w-4xl">
      {!d || !h ? <div className="flex justify-center py-6"><Spinner /></div> : (
        <div className="space-y-2 text-xs">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1">
            {[['Tanggal', fmtTgl(h.tanggal)], ['TPK', h.kode_tpk], ['Penerima', h.penerima], ['Tujuan', h.tujuan],
              ['Alat angkut', h.alat_angkut], ['Jenis kendaraan', h.jenis_kendaraan], ['Identitas alat angkut', h.identitas_alat_angkut],
              ['Pengemudi', h.nama_driver], ['Alasan', h.alasan], ['Keterangan', h.keterangan], ['Dibuat oleh', h.created_by]]
              .map(([k, v]) => <div key={k}><span style={{ color: 'var(--c-text3)' }}>{k}: </span>{v || '-'}</div>)}
          </div>
          <div className="max-h-80 overflow-auto border rounded" style={{ borderColor: 'var(--c-border)' }}>
            <table className="tbl"><thead><tr><th>#</th><th>ID</th><th>Potongan</th><th>Barcode</th><th>No. LHP</th><th>Jenis</th><th>Kelompok</th>
              <th className="num">Diameter</th><th className="num">Panjang</th><th className="num">Volume (m³)</th></tr></thead>
              <tbody>{d.batang.map((b, i) => (
                <tr key={i}><td>{i + 1}</td><td className="font-mono">{b.id_kayu}</td><td>{b.is_bucking ? 'Ya' : ''}</td><td className="font-mono">{b.id_barcode}</td>
                  <td>{b.no_lhp}</td><td>{b.jenis}</td><td>{b.kelompok_jenis}</td><td className="num">{fmtDiam(b.diameter_rata_cm)}</td>
                  <td className="num">{b.panjang_m}</td><td className="num">{fmtVol(b.volume_m3)}</td></tr>
              ))}</tbody>
              <tfoot><tr><td colSpan={9}>Jumlah {d.batang.length} batang</td><td className="num">{fmtVol(d.batang.reduce((a, b) => a + (b.volume_m3 || 0), 0))}</td></tr></tfoot>
            </table>
          </div>
        </div>
      )}
    </Modal>
  )
}

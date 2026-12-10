/**
 * Portal Industri - tab DKDS Olahan: dokumen angkutan produk olahan.
 */
import { useState, useEffect } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { RefreshCw, Plus, Trash2, Save, X, Edit2 } from 'lucide-react'
import { tahunOptions } from '../../utils/tahun'
import TombolPratinjau from '../../components/TombolPratinjau'
import { usePitaHalaman } from '../../components/PitaPerintah'
import { useConfirm } from '../../components/ConfirmModal'
import { fmtVol4 as fmtV, fmtInt as fmtN, fmtVol as fmtT, tglLokal, fmtTglSlash } from '../../utils/fmt'
import { useTpk, tpkBawaan, namaTpk, pTpk, JENIS_META, KELOMPOK_OPT, IsianAngkut, useBisaTulis } from './kerangka'

import type { Rec } from '../../types/data'
import { usePopupTutup } from '../../hooks/usePopupTutup'
export default function TabDKDS() {
  const konfirmasi = useConfirm()
  const { tpk, daftar } = useTpk()
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [docs, setDocs] = useState<Rec[]>([])
  const [mut, setMut] = useState<Rec | null>(null)
  const [stok, setStok] = useState<Rec>({})
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState(false)
  const [detail, setDetail] = useState<Rec | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const [d, m, s] = await Promise.all([
        api.get('/industri/dkds', { params: pTpk(tpk, { tahun, bulan }) }),
        api.get('/industri/mutasi-olahan', { params: pTpk(tpk, { tahun, bulan }) }),
        api.get('/industri/dkds/stok', { params: pTpk(tpk) }),
      ])
      setDocs(d.data || []); setMut(m.data); setStok(s.data || {})
    } catch { toast.error('Gagal memuat DKDS') }
    finally { setLoading(false) }
  }
  useEffect(() => { load()   }, [tahun, bulan]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const hapus = async (d: Rec) => {
    if (!await konfirmasi({ title: 'Hapus DKDS',
        message: `Hapus DKDS ${d.no_dkds}? Stok produk akan dikembalikan.`,
        confirmText: 'Ya, hapus' })) return
    try { await api.delete('/industri/dkds/' + d.id); toast.success('DKDS dihapus'); load() }
    catch (e) { toast.error((e.response && e.response.data && e.response.data.error) || 'Gagal hapus') }
  }
  const buka = async (d: Rec) => {
    try { const { data } = await api.get('/industri/dkds/' + d.id); setDetail(data) }
    catch { toast.error('Gagal memuat detail') }
  }

  // Perintah tab ini tampil di pita (gaya Word), bukan di badan lembar
  const bisaTulis = useBisaTulis()
  usePitaHalaman([{
    label: 'DKDS',
    utama: bisaTulis && { ikon: Plus, teks: 'Buat\nDKDS', aksi: () => setForm(true) },
    kecil: [{ ikon: RefreshCw, teks: 'Muat ulang', aksi: load, nonaktif: loading }],
  }, {
    label: 'Cetak',
    render: (
      <TombolPratinjau
        judul="Pratinjau & cetak LMKO (tab baru)"
        target={() => `/api/industri/mutasi-olahan/download?${new URLSearchParams(
          Object.entries(pTpk(tpk, { tahun, bulan })).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]))}`}/>
    ),
  }], [loading, tahun, bulan, tpk])

  return (
    <div className="space-y-4">
      <div className="bf p-4 flex flex-wrap items-end gap-3">
        <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Tahun</label>
          <select className="input" value={tahun} onChange={e => setTahun(+e.target.value)}>
            {tahunOptions().map(y => <option key={y}>{y}</option>)}
          </select></div>
        <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Bulan</label>
          <select className="input" value={bulan} onChange={e => setBulan(+e.target.value)}>
            {DKDS_BLN.slice(1).map((b, i) => <option key={i + 1} value={i + 1}>{b}</option>)}
          </select></div>
      </div>

      {/* Stok siap kirim */}
      <div className="card p-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs" style={{ color: 'var(--c-text2)' }}>
        <span style={{ fontWeight: 700 }}>STOK PRODUK SIAP KIRIM{tpk ? ' · ' + namaTpk(daftar, tpk).toUpperCase() : ' · SEMUA TPK'}</span>
        {Object.keys(stok).length === 0 ? <span>Belum ada stok produksi</span>
          : Object.entries(stok).map(([j, v]) => (
            <span key={j}>
              {(JENIS_META[j] && JENIS_META[j].label) || j}: <b style={{ color: 'var(--c-accent)' }}>{fmtV(v.total)} m³</b>
              {Object.keys(v.per_kelompok || {}).length > 0 && (
                <span style={{ color: 'var(--c-text3)' }}> ({Object.entries(v.per_kelompok).map(([k, x]) =>
                  (k === 'RC' ? 'Rimba Campuran' : k) + ' ' + fmtV(x)).join(' · ')})</span>
              )}
            </span>
          ))}
        <span style={{ color: 'var(--c-text3)' }}>· DKDS mengurangi stok ini</span>
      </div>

      {/* Mutasi LMKO */}
      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 font-bold text-sm" style={{ background: 'var(--c-surface2)', borderBottom: '1px solid var(--c-border)', color: 'var(--c-accent)' }}>
          Mutasi Kayu Olahan (LMKO) — {DKDS_BLN[bulan]} {tahun}
        </div>
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>Jenis Produk</th><th>Kelompok</th>
              <th className="num">Saldo Awal (m³)</th><th className="num">Produksi / Masuk (m³)</th>
              <th className="num">DKDS / Keluar (m³)</th><th className="num">Saldo Akhir (m³)</th>
              <th className="num">Jml DKDS</th>
            </tr></thead>
            <tbody>
              {!mut || mut.rows.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-6" style={{ color: 'var(--c-text3)' }}>Belum ada data</td></tr>
              ) : mut.rows.map((r: Rec, i: number) => (
                <tr key={i}>
                  <td className="font-semibold">{r.jenis_label}</td>
                  <td>{r.kelompok === 'RC' ? 'Rimba Campuran' : r.kelompok}</td>
                  <td className="num font-mono">{fmtV(r.saldo_awal)}</td>
                  <td className="num font-mono" style={{ color: 'var(--c-success)' }}>{fmtV(r.masuk)}</td>
                  <td className="num font-mono" style={{ color: 'var(--c-danger)' }}>{fmtV(r.keluar)}</td>
                  <td className="num font-mono font-bold">{fmtV(r.saldo_akhir)}</td>
                  <td className="num font-mono">{r.n_dkds}</td>
                </tr>
              ))}
              {mut && mut.rows.length > 0 && (
                <tr style={{ background: 'var(--t-teal-bg)', fontWeight: 700 }}>
                  <td>TOTAL</td><td></td>
                  <td className="num font-mono">{fmtV(mut.total.awal)}</td>
                  <td className="num font-mono">{fmtV(mut.total.masuk)}</td>
                  <td className="num font-mono">{fmtV(mut.total.keluar)}</td>
                  <td className="num font-mono">{fmtV(mut.total.akhir)}</td>
                  <td></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daftar DKDS */}
      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 font-bold text-sm" style={{ background: 'var(--c-surface2)', borderBottom: '1px solid var(--c-border)', color: 'var(--c-accent)' }}>
          Daftar DKDS — {docs.length} dokumen
        </div>
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>Jenis</th><th>No. DKDS</th><th>Tanggal</th><th>TPK</th><th>Penerima</th><th>Tujuan</th><th>Jenis Produk</th>
              <th className="num">Keping</th><th className="num">Volume (m³)</th><th></th>
            </tr></thead>
            <tbody>
              {docs.length === 0 ? (
                <tr><td colSpan={10} className="text-center py-6" style={{ color: 'var(--c-text3)' }}>
                  Belum ada DKDS pada periode ini. Klik <b>Buat DKDS</b> untuk menerbitkan dokumen.
                </td></tr>
              ) : docs.map(d => (
                <tr key={d.id}>
                  <td><span className={`badge ${d.jenis_dokumen === 'AFKIR' ? 'badge-amber' : 'badge-blue'}`}>{d.jenis_dokumen === 'AFKIR' ? 'Afkir' : 'DKDS'}</span></td>
                  <td className="font-mono font-semibold">{d.no_dkds}</td>
                  <td>{fmtTglSlash(d.tanggal)}</td>
                  <td>{namaTpk(daftar, d.kode_tpk)}</td>
                  <td>{d.penerima || '-'}</td>
                  <td>{d.tujuan || '-'}</td>
                  <td>{(d.jenis || '').split(', ').filter(Boolean).map((j: number) => (JENIS_META[j] && JENIS_META[j].label) || j).join(' · ') || '-'}</td>
                  <td className="num font-mono">{d.keping ? fmtN(d.keping) : '-'}</td>
                  <td className="num font-mono font-bold">{fmtV(d.volume_m3)}</td>
                  <td>
                    <div className="flex gap-1 justify-end">
                      <button className="btn btn-secondary btn-sm" onClick={() => buka(d)}>Detail</button>
                      <TombolPratinjau
                        label={null}
                        judul="Pratinjau & cetak DKDS (tab baru)"
                        target={`/api/industri/dkds/${d.id}/download`}/>
                      <button aria-label="Hapus" title="Hapus" className="btn btn-secondary btn-sm" disabled={!bisaTulis} onClick={() => hapus(d)}><Trash2 size={12} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-xs" style={{ color: 'var(--c-text3)' }}>
        DKDS = dokumen angkutan produk olahan (kayu gergajian, serpih, chipper) — <b>terpisah dari penjualan</b>.
        Setiap DKDS <b>mengurangi stok hasil produksi</b>. Mutasi LMKO mengikuti pola LMKB:
        <b> Saldo Awal + Produksi − DKDS = Saldo Akhir</b>.
      </p>

      {form && <DKDSForm onClose={() => setForm(false)} onSaved={() => { setForm(false); load() }} />}
      {detail && <DKDSDetail d={detail} onClose={() => setDetail(null)} onSaved={() => { setDetail(null); load() }} />}
    </div>
  )
}

// ─── DKDS Kayu Olahan — dokumen tersendiri, mengurangi stok produksi ─────────
const DKDS_BLN = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

function _itemBaru(jenis: string) {
  return jenis === 'gergajian'
    ? { jenis_produksi: 'gergajian', kelompok_jenis: 'Meranti', jenis_kayu: '', tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '', volume_m3: '', keterangan: '' }
    : { jenis_produksi: jenis, kelompok_jenis: '', volume_m3: '', berat_ton: '', keterangan: '' }
}

function _volItem(it: Rec) {
  if (it.jenis_produksi === 'gergajian') {
    const man = String(it.volume_m3 == null ? '' : it.volume_m3).trim()
    if (man !== '') return Math.round(Number(it.volume_m3) * 1e4) / 1e4 || 0
    const v = (Number(it.tebal_cm) / 100) * (Number(it.lebar_cm) / 100) * Number(it.panjang_m) * Number(it.jumlah_keping)
    return isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
  }
  return Math.round((Number(it.volume_m3) || 0) * 1e4) / 1e4
}

function DKDSForm({ onClose, onSaved, edit }: { onClose: () => void; onSaved: () => void; edit?: Rec | null }) {
  usePopupTutup(onClose)
  const { tpk, daftar } = useTpk()
  const today = tglLokal()
  const [h, setH] = useState(() => edit ? { ...edit.header, tanggal: String(edit.header.tanggal || '').slice(0, 10) } : {
    jenis_dokumen: 'DKDS', no_dkds: '', tanggal: today, penerima: '', tujuan: '', alamat_tujuan: '',
    alat_angkut: '', jenis_kendaraan: '', identitas_alat_angkut: '', nama_driver: '', no_skshhk: '', keterangan: '',
    kode_tpk: tpk || tpkBawaan('gergajian'),
  })
  // stok di TPK asal pengiriman, supaya terlihat sebelum disimpan
  const [stokTpk, setStokTpk] = useState<Rec>({})
  useEffect(() => {
    if (!h.kode_tpk) return
    api.get('/industri/dkds/stok', { params: { tpk: h.kode_tpk } })
      .then(r => setStokTpk(r.data || {})).catch(() => setStokTpk({}))
  }, [h.kode_tpk])
  const [items, setItems] = useState<Rec[]>(() => edit ? (edit.items || []).map((x: Rec) => ({ ...x })) : [_itemBaru('gergajian')])
  const [saving, setSaving] = useState(false)
  const set = (k: string, v: any) => setH((s: Rec) => ({ ...s, [k]: v }))
  const setI = (i: number, k: string, v: any) => setItems((rs: Rec[]) => rs.map((r: Rec, idx: number) => idx === i ? { ...r, [k]: v } : r))
  const addI = (jenis: string) => setItems((rs: Rec[]) => [...rs, _itemBaru(jenis)])
  const rmI = (i: number) => setItems((rs: Rec[]) => rs.filter((_: Rec, idx: number) => idx !== i))
  const total = Math.round(items.reduce((a: number, x: Rec) => a + _volItem(x), 0) * 1e4) / 1e4

  const simpan = async () => {
    if (!h.no_dkds || !h.no_dkds.trim()) return toast.error('No. DKDS wajib diisi')
    if (!h.tanggal) return toast.error('Tanggal wajib diisi')
    if (!items.length) return toast.error('Minimal 1 rincian produk')
    setSaving(true)
    try {
      const payload = { ...h, items }
      if (edit) await api.put('/industri/dkds/' + edit.header.id, payload)
      else await api.post('/industri/dkds', payload)
      toast.success(edit ? 'DKDS diperbarui' : 'DKDS tersimpan'); onSaved()
    } catch (e) { toast.error((e.response && e.response.data && e.response.data.error) || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-5xl w-full max-h-[88vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
            {edit ? 'Edit DKDS' : 'Buat DKDS Kayu Olahan'}
          </span>
          <button aria-label="Tutup" title="Tutup" className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div className="rounded-lg p-2.5 mb-3 flex flex-wrap items-center gap-3 text-xs"
          style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)', color: 'var(--c-text2)' }}>
          <label style={lbl}>TPK Asal *</label>
          <select className="input text-sm" style={{ width: 200 }} value={h.kode_tpk || ''}
            onChange={e => set('kode_tpk', e.target.value)}>
            {daftar.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
          <span>Stok siap kirim di TPK ini:</span>
          {Object.keys(stokTpk).length === 0 ? <b>kosong</b>
            : Object.entries(stokTpk).map(([j, v]) => (
              <span key={j}>{(JENIS_META[j] && JENIS_META[j].label) || j}{' '}
                <b className="font-mono" style={{ color: 'var(--c-accent)' }}>{fmtV(v.total)} m³</b></span>
            ))}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div><label style={lbl}>Jenis Dokumen *</label>
            <select className="input" value={h.jenis_dokumen || 'DKDS'} onChange={e => set('jenis_dokumen', e.target.value)}>
              <option value="DKDS">DKDS (dikirim)</option>
              <option value="AFKIR">Kayu Afkir</option>
            </select></div>
          <div><label style={lbl}>{h.jenis_dokumen === 'AFKIR' ? 'No. Dokumen Afkir *' : 'No. DKDS *'}</label>
            <input className="input font-mono" value={h.no_dkds || ''} onChange={e => set('no_dkds', e.target.value)} placeholder="mis. 01/DKDS/ITCI/2026" /></div>
          <div><label style={lbl}>Tanggal *</label>
            <input type="date" className="input" value={h.tanggal || ''} onChange={e => set('tanggal', e.target.value)} /></div>
          <div><label style={lbl}>No. SKSHHK</label>
            <input className="input font-mono" value={h.no_skshhk || ''} onChange={e => set('no_skshhk', e.target.value)} /></div>
          <div><label style={lbl}>Penerima</label>
            <input className="input" value={h.penerima || ''} onChange={e => set('penerima', e.target.value)} /></div>
          <div><label style={lbl}>Tujuan</label>
            <input className="input" value={h.tujuan || ''} onChange={e => set('tujuan', e.target.value)} /></div>
          <div><label style={lbl}>Alamat Tujuan</label>
            <input className="input" value={h.alamat_tujuan || ''} onChange={e => set('alamat_tujuan', e.target.value)} /></div>
          <IsianAngkut h={h} set={set} />
        </div>

        <div className="flex items-center justify-between mt-4 mb-2">
          <span className="text-xs font-bold" style={{ color: 'var(--c-text2)' }}>Rincian Produk ({items.length})</span>
          <div className="flex gap-1">
            {['gergajian', 'serpih', 'chipper'].map(j => (
              <button key={j} className="btn btn-secondary btn-sm" onClick={() => addI(j)}>
                <Plus size={12} /> {(JENIS_META[j] && JENIS_META[j].label) || j}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>Jenis Produk</th><th>Kelompok</th><th>Jenis Kayu</th>
              <th className="num">T (cm)</th><th className="num">L (cm)</th><th className="num">P (m)</th>
              <th className="num">Keping</th><th className="num">Volume (m³)</th><th className="num">Berat (ton)</th><th></th>
            </tr></thead>
            <tbody>
              {items.map((it: Rec, i: number) => {
                const gerg = it.jenis_produksi === 'gergajian'
                return (
                  <tr key={i}>
                    <td className="font-semibold">{(JENIS_META[it.jenis_produksi] && JENIS_META[it.jenis_produksi].label) || it.jenis_produksi}</td>
                    <td><select className="input" value={it.kelompok_jenis || ''} onChange={e => setI(i, 'kelompok_jenis', e.target.value)}>
                      <option value="">-</option>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select></td>
                    <td>{gerg ? <input className="input" value={it.jenis_kayu || ''} onChange={e => setI(i, 'jenis_kayu', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" step="0.01" className="input font-mono" value={it.tebal_cm ?? ''} onChange={e => setI(i, 'tebal_cm', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" step="0.01" className="input font-mono" value={it.lebar_cm ?? ''} onChange={e => setI(i, 'lebar_cm', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" step="0.01" className="input font-mono" value={it.panjang_m ?? ''} onChange={e => setI(i, 'panjang_m', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" className="input font-mono" value={it.jumlah_keping ?? ''} onChange={e => setI(i, 'jumlah_keping', e.target.value)} /> : '-'}</td>
                    <td><input type="number" step="0.0001" className="input font-mono" value={it.volume_m3 ?? ''}
                      onChange={e => setI(i, 'volume_m3', e.target.value)} placeholder={gerg ? 'auto' : '0'} title={gerg ? 'Kosongkan = hitung dari dimensi' : ''} /></td>
                    <td>{gerg ? '-' : <input type="number" step="0.0001" className="input font-mono" value={it.berat_ton ?? ''} onChange={e => setI(i, 'berat_ton', e.target.value)} />}</td>
                    <td><button aria-label="Hapus baris" title="Hapus baris" className="btn btn-secondary btn-sm" onClick={() => rmI(i)} disabled={items.length <= 1}><X size={12} /></button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
          <span className="text-xs" style={{ color: 'var(--c-text2)' }}>
            Total volume DKDS: <b className="font-mono" style={{ color: 'var(--c-text)' }}>{fmtV(total)} m³</b>
          </span>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={onClose} disabled={saving}>Batal</button>
            <button className="btn btn-primary btn-sm" onClick={simpan} disabled={saving}>
              {saving ? <><RefreshCw size={13} className="animate-spin" /> Menyimpan…</> : <><Save size={13} /> Simpan DKDS</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function DKDSDetail({ d, onClose, onSaved }: { d: Rec; onClose: () => void; onSaved: () => void }) {
  const bisaTulis = useBisaTulis()
  usePopupTutup(onClose)
  const { daftar } = useTpk()
  const [edit, setEdit] = useState(false)
  if (edit) return <DKDSForm edit={d} onClose={() => setEdit(false)} onSaved={onSaved} />
  const h = d.header || {}
  const total = (d.items || []).reduce((a: number, x: Rec) => a + Number(x.volume_m3 || 0), 0)
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-4xl w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>{h.jenis_dokumen === 'AFKIR' ? 'Kayu Afkir' : 'DKDS'} {h.no_dkds}</span>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" disabled={!bisaTulis} onClick={() => setEdit(true)}><Edit2 size={13} /> Edit</button>
            <button aria-label="Tutup" title="Tutup" className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs mb-3" style={{ color: 'var(--c-text2)' }}>
          <div>Tanggal: <b style={{ color: 'var(--c-text)' }}>{fmtTglSlash(h.tanggal)}</b></div>
          <div>TPK Asal: <b style={{ color: 'var(--c-text)' }}>{namaTpk(daftar, h.kode_tpk)}</b></div>
          <div>No. SKSHHK: <b style={{ color: 'var(--c-text)' }}>{h.no_skshhk || '-'}</b></div>
          <div>Penerima: <b style={{ color: 'var(--c-text)' }}>{h.penerima || '-'}</b></div>
          <div>Tujuan: <b style={{ color: 'var(--c-text)' }}>{h.tujuan || '-'}</b></div>
          <div>Alat Angkut: <b style={{ color: 'var(--c-text)' }}>{[h.alat_angkut, h.jenis_kendaraan, h.identitas_alat_angkut].filter(Boolean).join(' · ') || '-'}</b></div>
          <div>Pengemudi: <b style={{ color: 'var(--c-text)' }}>{h.nama_driver || '-'}</b></div>
          <div>Total Volume: <b style={{ color: 'var(--c-accent)' }}>{fmtV(total)} m³</b></div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>Jenis Produk</th><th>Kelompok</th><th>Jenis Kayu</th><th>Ukuran (T×L×P)</th>
              <th className="num">Keping</th><th className="num">Volume (m³)</th><th className="num">Berat (ton)</th>
            </tr></thead>
            <tbody>
              {(d.items || []).map((x: Rec) => (
                <tr key={x.id}>
                  <td className="font-semibold">{(JENIS_META[x.jenis_produksi] && JENIS_META[x.jenis_produksi].label) || x.jenis_produksi}</td>
                  <td>{x.kelompok_jenis === 'RC' ? 'Rimba Campuran' : (x.kelompok_jenis || '-')}</td>
                  <td>{x.jenis_kayu || '-'}</td>
                  <td className="font-mono">{x.tebal_cm != null ? `${fmtT(x.tebal_cm)}×${fmtT(x.lebar_cm)}×${fmtT(x.panjang_m)}` : '-'}</td>
                  <td className="num font-mono">{x.jumlah_keping != null ? fmtN(x.jumlah_keping) : '-'}</td>
                  <td className="num font-mono font-bold">{fmtV(x.volume_m3)}</td>
                  <td className="num font-mono">{x.berat_ton != null ? fmtT(x.berat_ton) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

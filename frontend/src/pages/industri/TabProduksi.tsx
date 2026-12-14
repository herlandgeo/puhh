/**
 * Portal Industri - tab Produksi: input bahan baku (habis sekali pakai) dan
 * set ukuran hasil per jenis produksi.
 */
import { useState, useEffect, type ChangeEvent } from 'react'
import { useAuth } from '../../hooks/useAuth'
import api, { tampilGalat } from '../../utils/api'
import toast from 'react-hot-toast'
import { Package, Download, RefreshCw, Plus, Trash2, Save, X, Sparkles, Edit2, Upload, Eye } from 'lucide-react'
import TabelAtribut from '../../components/TabelAtribut'
import KpiStrip from '../../components/KpiStrip'
import { fmtTgl, tglLokal } from '../../utils/fmt'
import { useConfirm } from '../../components/ConfirmModal'
import { fmtVol4 as fmtV, fmtVol as fmtKB, fmtInt as fmtN, fmtVol as fmtT } from '../../utils/fmt'
import { useTpk, tpkBawaan, namaTpk, pTpk, pTgl, FilterTanggal, JENIS_META, KELOMPOK_OPT, Loading, useBisaTulis, type Rentang } from './kerangka'
import LaporanPenggunaanKB from './LaporanPenggunaanKB'

import type { Rec } from '../../types/data'
import type { DaftarHalaman, ProduksiRow } from '../../types/industri'
import { usePopupTutup } from '../../hooks/usePopupTutup'
export default function TabProduksi() {
  const { tpk } = useTpk()
  const [jenis, setJenis] = useState('gergajian')
  const [ringkasan, setRingkasan] = useState<Rec | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [rentang, setRentang] = useState<Rentang>({ dari: '', ke: '' })

  useEffect(() => {
    api.get('/industri/produksi/ringkasan', { params: pTpk(tpk) }).then(r => setRingkasan(r.data)).catch(() => {})
  }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps -- tab dipasang ulang saat TPK berganti (key di IndustriPortal)

  const onChanged = () => setRefreshKey(k => k + 1)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {Object.entries(JENIS_META).map(([key, m]) => {
          const r = ringkasan?.[key] || {}
          const Icon = m.icon
          const active = jenis === key
          return (
            <button key={key} onClick={() => setJenis(key)}
              className="card p-4 text-left transition-all"
              style={{ borderColor: active ? m.color : 'var(--c-border)', borderWidth: active ? 2 : 1 }}>
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>{m.label}</div>
                <Icon size={16} style={{ color: m.color }} />
              </div>
              <div className="font-bold font-mono text-lg mt-1" style={{ color: m.color }}>
                {fmtV(r.stok)} m³ <span className="text-xs font-normal" style={{ color: 'var(--c-text3)' }}>stok</span>
              </div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>
                Produksi {fmtV(r.volume_olahan)} m³ · {fmtN(r.batch || 0)} batch · rendemen {r.rendemen != null ? `${r.rendemen}%` : '-'}
                {key !== 'gergajian' && r.berat_ton ? ` · ${fmtT(r.berat_ton)} ton` : ''}
              </div>
              {r.saldo_awal > 0 && (
                <div className="text-xs mt-0.5" style={{ color: 'var(--t-sky-tx)' }}>
                  termasuk saldo awal {fmtV(r.saldo_awal)} m³
                </div>
              )}
            </button>
          )
        })}
      </div>

      <ProduksiForm jenis={jenis} onSaved={onChanged} />
      <ProduksiList jenis={jenis} refreshKey={refreshKey} onChanged={onChanged}
        rentang={rentang} onRentang={setRentang} />
      <LaporanPenggunaanKB key={refreshKey} />
    </div>
  )
}

function ProduksiForm({ jenis, onSaved }: { jenis: string; onSaved: () => void }) {
  const bisaTulis = useBisaTulis()
  const { tpk, daftar } = useTpk()
  const m = JENIS_META[jenis]
  // TPK produksi: ikut pilihan portal bila ada, selain itu bawaan jenisnya
  const [kodeTpk, setKodeTpk] = useState(tpk || tpkBawaan(jenis))
  const today = tglLokal()
  const [tanggal, setTanggal] = useState(today)
  const [keterangan, setKeterangan] = useState('')
  const [bahanText, setBahanText] = useState('')
  const [groups, setGroups] = useState<Rec | null>(null)   // hasil resolve per kelompok
  const [invalid, setInvalid] = useState<Rec[]>([])
  const [resolving, setResolving] = useState(false)
  const [hasil, setHasil] = useState<Rec[]>([])
  const [saving, setSaving] = useState(false)

  const blankHasil = () => (jenis === 'gergajian'
    ? { no_po_ko: '', kelompok_jenis: 'Meranti', jenis_kayu: '', tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '', volume_olahan_m3: '', keterangan: '' }
    : { no_po_ko: '', volume_olahan_m3: '', berat_ton: '', keterangan: '' })

  // Reset semua saat ganti jenis produksi.
  useEffect(() => {
    setTanggal(today); setKeterangan(''); setBahanText('')
    setGroups(null); setInvalid([]); setHasil([blankHasil()])
    setKodeTpk(tpk || tpkBawaan(jenis))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jenis])

  const generate = async () => {
    const ids = bahanText.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)
    if (!ids.length) return toast.error('Masukkan minimal 1 ID batang')
    setResolving(true)
    try {
      const r = await api.post('/industri/bahan-baku/resolve', { ids, kode_tpk: kodeTpk })
      setGroups(r.data.groups || [])
      setInvalid(r.data.invalid || [])
      const valid = (r.data.groups || []).reduce((a: number, g: Rec) => a + g.count, 0)
      if (valid) toast.success(`${valid} batang valid`)
      else toast.error('Tidak ada batang valid')
    } catch (e) { tampilGalat(e, 'Gagal memproses ID batang') }
    finally { setResolving(false) }
  }

  const bahanList = (groups || []).flatMap((g: Rec) => g.batang.map((b: Rec) => ({ id_kayu: b.id_kayu, is_bucking: b.is_bucking })))
  const totalBahan = (groups || []).reduce((a: number, g: Rec) => a + (g.total_volume || 0), 0)

  const [bacaFile, setBacaFile] = useState(false)
  const [lewat, setLewat] = useState<Rec | null>(null)   // baris berkas yang tidak terbaca

  const unduhTemplateHasil = async () => {
    try {
      const res = await api.get('/industri/produksi/template-hasil',
        { params: { jenis }, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `PUHH_Template_Set_Ukuran_${jenis}.xlsx`; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  // Berkas hanya dibaca lalu masuk ke daftar di layar; penyimpanan tetap lewat
  // tombol Simpan Produksi supaya isinya bisa diperiksa dulu.
  const pilihBerkasHasil = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBacaFile(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const { data } = await api.post('/industri/produksi/baca-hasil', fd,
        { params: { jenis }, headers: { 'Content-Type': 'multipart/form-data' } })
      const masuk = (data.rows || []).map((r: Rec) => ({ ...blankHasil(), ...r }))
      setHasil(hs => {
        const adaIsi = hs.some(h => rowVol(h) > 0 || h.jenis_kayu || h.keterangan)
        return adaIsi ? [...hs, ...masuk] : masuk
      })
      // Rincian baris bermasalah ditahan di layar, bukan lewat toast yang
      // keburu hilang sebelum sempat dibaca.
      setLewat({ dibaca: data.dibaca, kosong: data.kosong || 0, baris: data.lewat || [] })
      toast.success(`${data.dibaca} set ukuran terbaca`
        + (data.dilewati ? ` · ${data.dilewati} baris dilewati` : ''), { duration: 5000 })
    } catch (e2) {
      const d = e2.response?.data
      setLewat(d?.lewat ? { dibaca: 0, kosong: d.kosong || 0, baris: d.lewat } : null)
      toast.error(d?.error || 'Gagal membaca berkas')
    } finally { setBacaFile(false) }
  }

  const setH = (i: number, k: string, v: any) => setHasil(hs => hs.map((h, idx) => idx === i ? { ...h, [k]: v } : h))
  const addH = () => setHasil(hs => [...hs, blankHasil()])
  const rmH = (i: number) => setHasil(hs => hs.filter((_, idx) => idx !== i))

  // Volume auto dari dimensi; bila user isi override manual, pakai itu.
  const autoVol = (h: Rec) => {
    const v = (Number(h.tebal_cm) / 100) * (Number(h.lebar_cm) / 100) * Number(h.panjang_m) * Number(h.jumlah_keping)
    return isFinite(v) && v > 0 ? v : 0
  }
  const rowVol = (h: Rec) => {
    if (jenis === 'gergajian') {
      const man = String(h.volume_olahan_m3 ?? '').trim()
      const v = man !== '' ? Number(h.volume_olahan_m3) : autoVol(h)
      return isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
    }
    return Math.round((Number(h.volume_olahan_m3) || 0) * 1e4) / 1e4
  }
  // Total = penjumlahan volume tiap baris yg SUDAH dibulatkan 4 desimal.
  const totalOlahan = Math.round(hasil.reduce((a, h) => a + rowVol(h), 0) * 1e4) / 1e4
  const rendemen = totalBahan > 0 ? (totalOlahan / totalBahan * 100) : null

  const save = async () => {
    if (!tanggal) return toast.error('Tanggal wajib diisi')
    if (!bahanList.length) return toast.error('Proses bahan baku (ID batang) dulu')
    if (totalOlahan <= 0) return toast.error('Isi minimal 1 set ukuran hasil')
    setSaving(true)
    try {
      const payload = {
        jenis_produksi: jenis, tanggal, keterangan, kode_tpk: kodeTpk,
        bahan_baku: bahanList,
        hasil: hasil.map(h => {
          if (jenis !== 'gergajian') return { ...h, volume_olahan_m3: h.volume_olahan_m3 }
          // gergajian: kirim override manual bila diisi, else biar backend hitung dari dimensi
          const man = String(h.volume_olahan_m3 ?? '').trim()
          return { ...h, volume_olahan_m3: man !== '' ? Number(h.volume_olahan_m3) : undefined }
        }),
      }
      await api.post('/industri/produksi', payload)
      toast.success(`Produksi ${m.label} tersimpan`)
      setBahanText(''); setGroups(null); setInvalid([]); setHasil([blankHasil()]); setKeterangan('')
      onSaved()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3">
        <m.icon size={16} style={{ color: m.color }} />
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Input Produksi {m.label}</span>
        <span className="text-xs" style={{ color: 'var(--c-text3)' }}>· {m.desc}</span>
      </div>

      {/* Header */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div>
          <label style={lbl}>Tanggal *</label>
          <input type="date" className="input" value={tanggal} onChange={e => setTanggal(e.target.value)} />
        </div>
        <div>
          <label style={lbl}>TPK *</label>
          <select className="input" value={kodeTpk} onChange={e => {
            // bahan baku yang sudah dicek berlaku untuk TPK lama, jadi dikosongkan
            setKodeTpk(e.target.value); setGroups(null); setInvalid([])
          }}>
            {daftar.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
        </div>
        <div className="col-span-2 md:col-span-2">
          <label style={lbl}>Keterangan</label>
          <input className="input" value={keterangan} onChange={e => setKeterangan(e.target.value)} placeholder="Opsional…" />
        </div>
      </div>

      {/* Bahan baku - input ID batang */}
      <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="flex items-center gap-2 mb-2">
          <Package size={14} style={{ color: 'var(--c-accent)' }} />
          <span className="font-bold text-xs uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>Bahan Baku - ID Batang / ID Barcode (Kayu Masuk)</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <textarea className="input font-mono" rows={3} value={bahanText}
              onChange={e => setBahanText(e.target.value)}
              placeholder="Tempel / scan ID batang ATAU ID barcode QR - pisahkan spasi, koma, atau baris baru…" />
          </div>
          <div className="flex flex-col justify-start">
            <button className="btn btn-secondary btn-sm" onClick={generate} disabled={resolving}>
              {resolving ? <RefreshCw size={13} className="animate-spin" /> : <><Sparkles size={13} /> Proses</>}
            </button>
            {groups && (
              <div className="text-xs mt-2" style={{ color: 'var(--c-text2)' }}>
                {bahanList.length} batang · <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtKB(totalBahan)} m³</span>
              </div>
            )}
          </div>
        </div>

        {groups && groups.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
            {groups.map((g: Rec) => (
              <div key={g.kelompok_jenis} className="rounded-lg p-3" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
                <div className="flex items-center justify-between mb-1">
                  {g.kelompok_jenis === 'Meranti'
                    ? <span className="badge badge-teal">Meranti</span>
                    : <span className="badge badge-blue">{g.kelompok_jenis === 'RC' ? 'Rimba Campuran' : g.kelompok_jenis}</span>}
                  <span className="text-xs font-mono font-bold" style={{ color: 'var(--c-text)' }}>{fmtKB(g.total_volume)} m³</span>
                </div>
                <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{fmtN(g.count)} batang</div>
              </div>
            ))}
          </div>
        )}
        {invalid.length > 0 && (
          <div className="rounded-lg p-3 mt-3" style={{ background: 'rgba(220,38,38,.08)', border: '1px solid rgba(220,38,38,.3)' }}>
            <div className="text-xs font-bold mb-1" style={{ color: 'var(--c-danger)' }}>{invalid.length} ID tidak dipakai:</div>
            <div className="text-xs font-mono" style={{ color: 'var(--c-text2)' }}>
              {invalid.map((v, i) => <div key={i}>{v.id} - {v.reason}</div>)}
            </div>
          </div>
        )}
      </div>

      {/* Hasil - set ukuran (multi) */}
      <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <m.icon size={14} style={{ color: m.color }} />
            <span className="font-bold text-xs uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>Hasil Produksi - Set Ukuran</span>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={unduhTemplateHasil}
              title="Unduh template Excel set ukuran untuk diisi lalu diunggah">
              <Download size={13} /> Template
            </button>
            <label className="btn btn-secondary btn-sm"
              style={{ cursor: bacaFile ? 'wait' : 'pointer' }}
              title="Unggah Excel; isinya mengisi daftar set ukuran di bawah untuk diperiksa dulu">
              {bacaFile ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}
              {bacaFile ? 'Membaca…' : 'Unggah'}
              <input type="file" accept=".xlsx" hidden disabled={bacaFile} onChange={pilihBerkasHasil} />
            </label>
            <button className="btn btn-secondary btn-sm" onClick={addH}><Plus size={13} /> Tambah Ukuran</button>
          </div>
        </div>

        {lewat && (lewat.baris.length > 0 || lewat.kosong > 0) && (
          <div className="rounded-lg p-3 mb-2 text-xs"
            style={{ background: 'var(--t-kuning-bg3)', border: '1px solid var(--t-oranye-garis)', color: 'var(--t-oranye-tx)' }}>
            <div className="flex items-start justify-between gap-2">
              <div className="font-bold">
                {lewat.dibaca} baris terbaca · {lewat.baris.length + lewat.kosong} dilewati
              </div>
              <button onClick={() => setLewat(null)} title="Tutup"
                style={{ lineHeight: 1 }}><X size={13} /></button>
            </div>
            <ul className="mt-1.5 space-y-0.5">
              {lewat.baris.map((x: Rec, i: number) => (
                <li key={i}>• Baris {x.baris}: {x.alasan}</li>
              ))}
              {lewat.kosong > 0 && <li>• {lewat.kosong} baris kosong dilewati</li>}
            </ul>
          </div>
        )}

        <div className="space-y-2">
          {hasil.map((h, i) => (
            <div key={i} className="rounded-lg p-2" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              {jenis === 'gergajian' ? (
                <div className="grid grid-cols-2 md:grid-cols-9 gap-2 items-end">
                  <div>
                    <label style={lbl}>No. Po.KO</label>
                    <input className="input" value={h.no_po_ko || ''} placeholder="Po-KO/001"
                      onChange={e => setH(i, 'no_po_ko', e.target.value)} /></div>
                  <div>
                    <label style={lbl}>Kelompok</label>
                    <select className="input" value={h.kelompok_jenis} onChange={e => setH(i, 'kelompok_jenis', e.target.value)}>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={lbl}>Jenis Kayu</label>
                    <input className="input" value={h.jenis_kayu} onChange={e => setH(i, 'jenis_kayu', e.target.value)} placeholder="Meranti…" />
                  </div>
                  <div><label style={lbl}>Tebal (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={h.tebal_cm} onChange={e => setH(i, 'tebal_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Lebar (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={h.lebar_cm} onChange={e => setH(i, 'lebar_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Panjang (m)</label>
                    <input type="number" step="0.01" className="input font-mono" value={h.panjang_m} onChange={e => setH(i, 'panjang_m', e.target.value)} /></div>
                  <div><label style={lbl}>Keping</label>
                    <input type="number" className="input font-mono" value={h.jumlah_keping} onChange={e => setH(i, 'jumlah_keping', e.target.value)} /></div>
                  <div><label style={lbl}>Vol (m³)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={h.volume_olahan_m3}
                      onChange={e => setH(i, 'volume_olahan_m3', e.target.value)}
                      placeholder={autoVol(h) ? fmtV(autoVol(h)) : 'auto'} title="Kosongkan = otomatis dari dimensi" /></div>
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-mono font-bold flex-1" style={{ color: m.color }}>{fmtV(rowVol(h))}</span>
                    <button aria-label="Hapus baris" title="Hapus baris" className="btn btn-secondary btn-sm" onClick={() => rmH(i)} disabled={hasil.length <= 1}><X size={13} /></button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
                  <div><label style={lbl}>No. Po.KO</label>
                    <input className="input" value={h.no_po_ko || ''} placeholder="Po-KO/001"
                      onChange={e => setH(i, 'no_po_ko', e.target.value)} /></div>
                  <div><label style={lbl}>Volume (m³ curah) *</label>
                    <input type="number" step="0.0001" className="input font-mono" value={h.volume_olahan_m3} onChange={e => setH(i, 'volume_olahan_m3', e.target.value)} placeholder="0" /></div>
                  <div><label style={lbl}>Berat (ton/BDMT)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={h.berat_ton} onChange={e => setH(i, 'berat_ton', e.target.value)} placeholder="0" /></div>
                  <div><label style={lbl}>Keterangan</label>
                    <input className="input" value={h.keterangan} onChange={e => setH(i, 'keterangan', e.target.value)} placeholder="Opsional…" /></div>
                  <div className="flex justify-end">
                    <button className="btn btn-secondary btn-sm" onClick={() => rmH(i)} disabled={hasil.length <= 1}><X size={13} /> Hapus</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
          Vol olahan: <span className="font-mono font-bold" style={{ color: m.color }}>{fmtV(totalOlahan)} m³</span>
          <span className="mx-2">·</span>
          Rendemen: <span className="font-mono font-bold" style={{ color: rendemen != null && rendemen <= 100 ? 'var(--t-teal-kuat)' : 'var(--c-danger)' }}>
            {rendemen != null ? `${rendemen.toFixed(2)}%` : '-'}
          </span>
        </div>
        <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || !bisaTulis}>
          {saving ? <RefreshCw size={13} className="animate-spin" /> : <><Save size={13} /> Simpan Produksi</>}
        </button>
      </div>
    </div>
  )
}

function ProduksiList({ jenis, refreshKey, onChanged, rentang = {}, onRentang }: {
  jenis: string
  refreshKey: number
  onChanged: () => void
  rentang?: Rentang
  onRentang: (r: Rentang) => void
}) {
  const konfirmasi = useConfirm()
  const { tpk, daftar } = useTpk()
  const bisaTulis = useBisaTulis()
  const [d, setD] = useState<DaftarHalaman<ProduksiRow> | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [del, setDel] = useState<number | null>(null)
  const [detail, setDetail] = useState<Rec | null>(null)   // {id, header, bahan, hasil}
  const m = JENIS_META[jenis]

  useEffect(() => { setPage(1) }, [jenis])
  useEffect(() => {
    setLoading(true)
    api.get<DaftarHalaman<ProduksiRow>>('/industri/produksi', { params: pTgl(rentang, pTpk(tpk, { jenis, page, per_page: 25 })) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat data produksi'))
      .finally(() => setLoading(false))
  }, [jenis, page, refreshKey, rentang.dari, rentang.ke]) // eslint-disable-line react-hooks/exhaustive-deps -- tab dipasang ulang saat TPK berganti; rentang diwakili rentang.dari/ke

  // kembali ke halaman pertama saat rentang tanggal diganti
  useEffect(() => { setPage(1) }, [rentang.dari, rentang.ke])

  const hapus = async (id: number) => {
    if (!await konfirmasi({ title: 'Hapus produksi',
        message: 'Hapus produksi ini? Batang bahan bakunya akan bebas kembali.',
        confirmText: 'Ya, hapus' })) return
    setDel(id)
    try {
      await api.delete(`/industri/produksi/${id}`)
      toast.success('Data dihapus'); onChanged()
    } catch { toast.error('Gagal menghapus') }
    finally { setDel(null) }
  }

  const lihat = async (id: number) => {
    try {
      const r = await api.get(`/industri/produksi/${id}`)
      setDetail({ id, ...r.data })
    } catch { toast.error('Gagal memuat detail') }
  }

  if (loading && !d) return <Loading />
  const rows = d?.data || []
  const pg = d?.pagination ?? { page: 1, per_page: 50, total: 0, total_pages: 1 }
  const isGerg = jenis === 'gergajian'

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 flex items-center justify-between"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
          Riwayat Produksi {m.label} <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>· {fmtN(pg.total)} batch</span>
        </span>
      </div>
      {onRentang && (
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <FilterTanggal nilai={rentang} onUbah={onRentang} label="Tanggal produksi" />
        </div>
      )}
      <div className="overflow-x-auto">
        <KpiStrip items={[
          { label: `Produksi ${m.label}`, ikon: m.icon, warna: m.color, nilai: fmtN(rows.length), sub: 'kegiatan' },
          { label: 'Bahan Baku', nilai: `${fmtKB(rows.reduce((a: number, r: Rec) => a + (Number(r.bahan_baku_m3) || 0), 0))} m³` },
          { label: 'Vol Olahan', nilai: `${fmtV(rows.reduce((a: number, r: Rec) => a + (Number(r.volume_olahan_m3) || 0), 0))} m³`, warna: 'var(--t-teal-kuat)' },
        ]} />
        <TabelAtribut
          judul={`Produksi ${m.label}`} kunciBaris="id" kosong={`Belum ada produksi ${m.label}`}
          kolom={[
    { kunci: 'tanggal', label: 'Tanggal', lebar: 150, nilai: r => r.tanggal,
      render: r => <>{r.tanggal ? fmtTgl(r.tanggal) : ''}{r.saldo_awal && (
        <span className="badge ml-1.5" style={{ background: 'var(--t-sky-bg2)', color: 'var(--t-sky-tx)', border: '1px solid var(--t-sky-garis)' }}
          title="Stok awal; dihitung sebagai stok, tidak dihitung sebagai hasil produksi maupun rendemen">Saldo Awal</span>)}</> },
    { kunci: 'kode_tpk', label: 'Lokasi TPK', lebar: 150, nilai: r => namaTpk(daftar, r.kode_tpk),
      render: r => <span className="badge" style={r.kode_tpk === 'TPKO-KM1'
        ? { background: 'var(--t-ungu-bg3)', color: 'var(--t-ungu-tx3)', border: '1px solid var(--t-ungu-garis2)' }
        : { background: 'var(--t-hijau-bg3)', color: 'var(--t-hijau-tx3)', border: '1px solid var(--t-hijau-garis2)' }}>{namaTpk(daftar, r.kode_tpk)}</span> },
    { kunci: 'batang', label: 'Batang', lebar: 70, num: true, nilai: r => Number(r.batang) || 0, format: v => fmtN(v), jumlah: true },
    { kunci: 'bahan_baku_m3', label: 'Bahan Baku (m³)', lebar: 115, num: true, nilai: r => Number(r.bahan_baku_m3) || 0, format: fmtKB, jumlah: true, labelJumlah: 'Bahan baku' },
    { kunci: 'hasil_count', label: 'Set Ukuran', lebar: 80, num: true, format: v => fmtN(v) },
    { kunci: 'volume_olahan_m3', label: 'Vol Olahan (m³)', lebar: 115, num: true, nilai: r => Number(r.volume_olahan_m3) || 0, format: fmtV, jumlah: true, labelJumlah: 'Olahan' },
    !isGerg && { kunci: 'berat_ton', label: 'Berat (ton)', lebar: 90, num: true, format: v => v ? fmtT(v) : '' },
    { kunci: 'rendemen', label: 'Rendemen', lebar: 85, num: true, render: r => <span style={{ color: r.rendemen != null && r.rendemen <= 100 ? 'var(--t-teal-kuat)' : 'var(--c-danger)' }}>{r.rendemen != null ? `${fmtT(r.rendemen)}%` : ''}</span> },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 170 },
    { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button className="ta-alat" onClick={() => lihat(r.id)} title="Rincian bahan & hasil"><Eye size={12} /></button>
          <button className="ta-alat" disabled={del === r.id || !bisaTulis} onClick={() => hapus(r.id)} title="Hapus" style={{ color: 'var(--c-danger)' }}>
            {del === r.id ? <RefreshCw size={12} className="animate-spin" /> : <Trash2 size={12} />}
          </button>
        </span>) },
  ]}
          baris={rows}
          onKlikGanda={r => lihat(r.id)}
        />
      </div>
      {pg.total_pages > 1 && (
        <div className="flex items-center justify-center gap-2 p-3" style={{ borderTop: '1px solid var(--c-border)' }}>
          <button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Sebelumnya</button>
          <span className="text-xs" style={{ color: 'var(--c-text2)' }}>{page} / {pg.total_pages}</span>
          <button className="btn btn-secondary btn-sm" disabled={page >= pg.total_pages} onClick={() => setPage(p => p + 1)}>Berikutnya</button>
        </div>
      )}

      {detail && <ProduksiDetailModal jenis={jenis} d={detail}
        onClose={() => setDetail(null)}
        onSaved={() => { setDetail(null); onChanged() }} />}
    </div>
  )
}

function ProduksiDetailModal({ jenis, d, onClose, onSaved }: { jenis: string; d: Rec; onClose: () => void; onSaved: () => void }) {
  usePopupTutup(onClose)
  const isGerg = jenis === 'gergajian'
  const { user } = useAuth()
  const isSuper = user?.role === 'superadmin'
  const [edit, setEdit] = useState(false)
  const [rows, setRows] = useState(() => (d.hasil || []).map((h: Rec) => ({ ...h })))
  // header.tanggal dari jsonify = string GMT ("Thu, 23 Jul 2026…") → normalisasi YYYY-MM-DD.
  const toYMD = (v: any) => {
    if (!v) return ''
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return String(v).slice(0, 10)
    const dt = new Date(v)
    return isNaN(dt.getTime()) ? '' : dt.toISOString().slice(0, 10)
  }
  const [tanggal, setTanggal] = useState(toYMD(d.header?.tanggal))
  const [keterangan, setKeterangan] = useState(d.header?.keterangan || '')
  const [saving, setSaving] = useState(false)

  const setR = (i: number, k: string, v: any) => setRows((rs: Rec[]) => rs.map((r: Rec, idx: number) => idx === i ? { ...r, [k]: v } : r))
  const rmR = (i: number) => setRows((rs: Rec[]) => rs.filter((_: Rec, idx: number) => idx !== i))
  // Tambah set ukuran hasil baru saat edit (ikut kelompok baris terakhir).
  const addR = () => setRows((rs: Rec[]) => [...rs, isGerg
    ? { kelompok_jenis: rs[rs.length - 1]?.kelompok_jenis || 'Meranti', jenis_kayu: '',
        no_po_ko: '', tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '', volume_olahan_m3: '', keterangan: '' }
    : { no_po_ko: '', volume_olahan_m3: '', berat_ton: '', keterangan: '' }])

  // Vol per baris (override manual > dimensi utk gergajian), dibulatkan 4 desimal.
  const rowVol = (h: Rec) => {
    if (isGerg) {
      const man = String(h.volume_olahan_m3 ?? '').trim()
      let v
      if (man !== '') v = Number(h.volume_olahan_m3)
      else v = (Number(h.tebal_cm) / 100) * (Number(h.lebar_cm) / 100) * Number(h.panjang_m) * Number(h.jumlah_keping)
      return isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
    }
    return Math.round((Number(h.volume_olahan_m3) || 0) * 1e4) / 1e4
  }
  const totalVol = Math.round(rows.reduce((a: number, h: Rec) => a + rowVol(h), 0) * 1e4) / 1e4

  const simpan = async () => {
    if (!rows.length) return toast.error('Minimal 1 set ukuran hasil')
    setSaving(true)
    try {
      const hasil = rows.map((h: Rec) => isGerg
        ? { kelompok_jenis: h.kelompok_jenis, jenis_kayu: h.jenis_kayu, tebal_cm: h.tebal_cm,
            lebar_cm: h.lebar_cm, panjang_m: h.panjang_m, jumlah_keping: h.jumlah_keping,
            volume_olahan_m3: String(h.volume_olahan_m3 ?? '').trim() !== '' ? Number(h.volume_olahan_m3) : undefined,
            keterangan: h.keterangan }
        : { volume_olahan_m3: h.volume_olahan_m3, berat_ton: h.berat_ton, keterangan: h.keterangan })
      await api.put(`/industri/produksi/${d.id}`, { tanggal, keterangan, hasil })
      toast.success('Produksi diperbarui'); onSaved()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-3xl w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Detail Produksi #{d.id}</span>
          <div className="flex items-center gap-2">
            {isSuper && isGerg && !edit && (
              <button className="btn btn-secondary btn-sm" onClick={() => setEdit(true)}><Edit2 size={13} /> Edit</button>
            )}
            <button aria-label="Tutup" title="Tutup" className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
          </div>
        </div>

        {edit && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
            <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Tanggal</label>
              <input type="date" className="input" value={tanggal} onChange={e => setTanggal(e.target.value)} /></div>
            <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Keterangan</label>
              <input className="input" value={keterangan} onChange={e => setKeterangan(e.target.value)} placeholder="Opsional…" /></div>
          </div>
        )}

        <div className="text-xs mb-2" style={{ color: 'var(--c-text2)' }}>
          Bahan Baku ({d.bahan?.length || 0} batang)
        </div>
        <div className="overflow-x-auto mb-4">
          <table className="tbl">
            <thead><tr><th>ID Kayu</th><th>Kelompok</th><th>Jenis</th><th>SKSHHK</th><th className="num">Volume (m³)</th></tr></thead>
            <tbody>
              {(d.bahan || []).map((b: Rec) => (
                <tr key={b.id}>
                  <td className="font-mono text-xs">{b.id_kayu}{b.is_bucking ? ' (potongan)' : ''}</td>
                  <td className="text-xs">{b.kelompok_jenis || '-'}</td>
                  <td className="text-xs">{b.jenis || '-'}</td>
                  <td className="font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{b.no_skshhk || '-'}</td>
                  <td className="num font-mono">{fmtKB(b.volume_m3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="text-xs mb-2 flex items-center justify-between" style={{ color: 'var(--c-text2)' }}>
          <span>Hasil Produksi ({rows.length} set)</span>
          <span>Vol olahan: <span className="font-mono font-bold" style={{ color: 'var(--c-text)' }}>{fmtV(totalVol)} m³</span></span>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              {isGerg
                ? <tr><th>No. Po.KO</th><th>Kelompok</th><th>Jenis Kayu</th>{edit ? <><th className="num">T</th><th className="num">L</th><th className="num">P</th></> : <th>Ukuran (T×L×P)</th>}<th className="num">Keping</th><th className="num">Vol (m³)</th>{edit && <th></th>}</tr>
                : <tr><th>No. Po.KO</th><th className="num">Vol (m³)</th><th className="num">Berat (ton)</th><th>Keterangan</th></tr>}
            </thead>
            <tbody>
              {rows.map((h: Rec, i: number) => isGerg ? (
                <tr key={h.id ?? i}>
                  {edit ? (
                    <>
                      <td><input className="input" value={h.no_po_ko || ''} placeholder="Po-KO/001"
                        onChange={e => setR(i, 'no_po_ko', e.target.value)} /></td>
                      <td><select className="input" value={h.kelompok_jenis || ''} onChange={e => setR(i, 'kelompok_jenis', e.target.value)}>
                        {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                      </select></td>
                      <td><input className="input" value={h.jenis_kayu || ''} onChange={e => setR(i, 'jenis_kayu', e.target.value)} /></td>
                      <td><input type="number" step="0.01" className="input font-mono" value={h.tebal_cm ?? ''} onChange={e => setR(i, 'tebal_cm', e.target.value)} /></td>
                      <td><input type="number" step="0.01" className="input font-mono" value={h.lebar_cm ?? ''} onChange={e => setR(i, 'lebar_cm', e.target.value)} /></td>
                      <td><input type="number" step="0.01" className="input font-mono" value={h.panjang_m ?? ''} onChange={e => setR(i, 'panjang_m', e.target.value)} /></td>
                      <td><input type="number" className="input font-mono" value={h.jumlah_keping ?? ''} onChange={e => setR(i, 'jumlah_keping', e.target.value)} /></td>
                      <td><input type="number" step="0.0001" className="input font-mono" value={h.volume_olahan_m3 ?? ''} onChange={e => setR(i, 'volume_olahan_m3', e.target.value)} placeholder="auto" title="Kosongkan = otomatis dari dimensi" /></td>
                      <td><button aria-label="Hapus baris" title="Hapus baris" className="btn btn-secondary btn-sm" onClick={() => rmR(i)} disabled={rows.length <= 1}><X size={13} /></button></td>
                    </>
                  ) : (
                    <>
                      <td className="font-mono text-xs">{h.no_po_ko || '-'}</td>
                      <td className="text-xs">{h.kelompok_jenis || '-'}</td>
                      <td className="text-xs">{h.jenis_kayu || '-'}</td>
                      <td className="font-mono text-xs">{h.tebal_cm != null ? `${fmtT(h.tebal_cm)}×${fmtT(h.lebar_cm)}×${fmtT(h.panjang_m)}` : '-'}</td>
                      <td className="num font-mono">{h.jumlah_keping != null ? fmtN(h.jumlah_keping) : '-'}</td>
                      <td className="num font-mono font-bold">{fmtV(rowVol(h))}</td>
                    </>
                  )}
                </tr>
              ) : (
                <tr key={h.id ?? i}>
                  <td className="font-mono text-xs">{h.no_po_ko || '-'}</td>
                  <td className="num font-mono font-bold">{fmtV(h.volume_olahan_m3)}</td>
                  <td className="num font-mono">{h.berat_ton != null ? fmtT(h.berat_ton) : '-'}</td>
                  <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{h.keterangan || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {edit && (
          <button className="btn btn-secondary btn-sm mt-2 w-full" onClick={addR} disabled={saving}>
            <Plus size={13} /> Tambah Set Ukuran Hasil
          </button>
        )}

        {edit && (
          <div className="flex items-center justify-end gap-2 mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => { setEdit(false); setRows((d.hasil || []).map((h: Rec) => ({ ...h }))) }} disabled={saving}>Batal</button>
            <button className="btn btn-primary btn-sm" onClick={simpan} disabled={saving}>
              {saving ? <><RefreshCw size={13} className="animate-spin" /> Menyimpan…</> : <><Save size={13} /> Simpan</>}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

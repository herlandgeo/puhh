/**
 * Portal Industri - tab Penjualan: jual produk olahan, tolak oversell.
 */
import { useState, useEffect } from 'react'
import api, { tampilGalat } from '../../utils/api'
import toast from 'react-hot-toast'
import { RefreshCw, Plus, Trash2, Save, ShoppingCart, X, Eye } from 'lucide-react'
import TabelAtribut from '../../components/TabelAtribut'
import KpiStrip from '../../components/KpiStrip'
import { fmtTgl, tglLokal, fmtTglSlashJam } from '../../utils/fmt'
import { useConfirm } from '../../components/ConfirmModal'
import { fmtVol4 as fmtV, fmtInt as fmtN } from '../../utils/fmt'
import { useTpk, tpkBawaan, namaTpk, pTpk, pTgl, FilterTanggal, JENIS_META, KELOMPOK_OPT, Loading, IsianAngkut, useBisaTulis, type Rentang } from './kerangka'
import PenjualanDetailModal from './PenjualanDetailModal'
import PilihPoKo, { alokasiSemua, bermasalah, RingkasanPoKo, type PoKo } from './PilihPoKo'

import type { Rec } from '../../types/data'
import type { DaftarHalaman, PenjualanOlahanRow } from '../../types/industri'
// ─── Penjualan Produk Olahan ─────────────────────────────────────────────────
export default function TabPenjualan() {
  const { tpk } = useTpk()
  const [ringkasan, setRingkasan] = useState<Rec | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [rentang, setRentang] = useState<Rentang>({ dari: '', ke: '' })
  useEffect(() => {
    api.get('/industri/penjualan-olahan/ringkasan', { params: pTpk(tpk) }).then(r => setRingkasan(r.data)).catch(() => {})
  }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps -- tab dipasang ulang saat TPK berganti (key di IndustriPortal)
  const onChanged = () => setRefreshKey(k => k + 1)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {Object.entries(JENIS_META).map(([key, meta]) => {
          const r = ringkasan?.[key] || {}
          const Icon = meta.icon
          return (
            <div key={key} className="card p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>{meta.label}</div>
                <Icon size={16} style={{ color: meta.color }} />
              </div>
              <div className="font-bold font-mono text-lg mt-1" style={{ color: meta.color }}>{fmtV(r.volume)} m³</div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>
                {fmtN(r.n || 0)} transaksi{r.nilai ? ` · Rp ${fmtN(Math.round(r.nilai))}` : ''}
              </div>
            </div>
          )
        })}
      </div>
      <PenjualanForm onSaved={onChanged} />
      <PenjualanList refreshKey={refreshKey} onChanged={onChanged}
        rentang={rentang} onRentang={setRentang} />
    </div>
  )
}

// Draf penjualan ditahan per peramban; dihapus begitu penjualan tersimpan.
const DRAF_JUAL = 'sipuhh_industri_draf_jual'

function PenjualanForm({ onSaved }: { onSaved: () => void }) {
  const bisaTulis = useBisaTulis()
  const { tpk, daftar } = useTpk()
  const today = tglLokal()
  const blank = () => ({
    tanggal: today, jenis_produksi: 'gergajian', kode_pembeli: '', id_po_customer: '',
    kode_tpk: tpk || tpkBawaan('gergajian'),
    no_dokumen: '', no_dko: '', harga_satuan: '',
    tujuan_bongkar: '', alamat_bongkar: '', keterangan: '',
    alat_angkut: '', jenis_kendaraan: '', identitas_alat_angkut: '', nama_driver: '',
  })
  // Satu dokumen boleh memuat beberapa kelompok jenis & set ukuran.
  const blankItem = () => ({
    kelompok_jenis: 'Meranti', jenis_kayu: '', no_po_ko_list: [] as string[],
    tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '',
    volume_m3: '', berat_ton: '', keterangan: '',
  })
  const [f, setF] = useState(blank)
  const [items, setItems] = useState([blankItem()])
  const [pembeli, setPembeli] = useState<Rec[]>([])
  const [saving, setSaving] = useState(false)
  const [draf, setDraf] = useState<Rec | null>(null)        // {waktu} bila ada draf tertahan

  // Draf ditahan di peramban ini saja; isinya belum masuk basis data sampai
  // tombol Simpan ditekan. Semua akses dibungkus try/catch karena penyimpanan
  // peramban bisa ditolak (mode privat, setelan situs).
  const bacaDraf = () => {
    try {
      const t = localStorage.getItem(DRAF_JUAL)
      return t ? JSON.parse(t) : null
    } catch { return null }
  }
  const tulisDraf = (isi: Rec) => {
    try { localStorage.setItem(DRAF_JUAL, JSON.stringify(isi)); return true }
    catch { return false }
  }
  const buangDraf = () => {
    try { localStorage.removeItem(DRAF_JUAL) } catch { /* abaikan */ }
    setDraf(null)
  }

  const simpanDraf = () => {
    const isi = { f, items, waktu: new Date().toISOString() }
    if (!tulisDraf(isi)) return toast.error('Peramban menolak menyimpan draf')
    setDraf({ waktu: isi.waktu })
    toast.success(`Draf ditahan · ${items.filter(x => volItem(x) > 0).length} set ukuran`)
  }

  // Pulihkan draf sekali saat form dibuka.
  useEffect(() => {
    const d = bacaDraf()
    if (!d) return
    if (d.f) setF(s => ({ ...s, ...d.f }))
    // draf lama (no_po_ko teks) → daftar pilihan
    if (Array.isArray(d.items) && d.items.length) setItems(d.items.map((x: Rec) => ({
      ...x, no_po_ko_list: Array.isArray(x.no_po_ko_list) ? x.no_po_ko_list
        : String(x.no_po_ko || '').split(',').map(s => s.trim()).filter(Boolean),
    })))
    setDraf({ waktu: d.waktu })
  }, [])
  const set = (k: string, v: any) => setF(s => ({ ...s, [k]: v }))
  const setI = (i: number, k: string, v: any) => setItems(xs => xs.map((x, idx) => idx === i ? { ...x, [k]: v } : x))
  const addI = () => setItems(xs => [...xs, blankItem()])
  const rmI  = (i: number) => setItems(xs => xs.filter((_, idx) => idx !== i))

  const [stok, setStok] = useState<Rec>({})
  // stok yang ditampilkan & diperiksa adalah stok di TPK penjualan ini
  const loadStok = (kode = f.kode_tpk) => api.get('/industri/stok-produk', { params: pTpk(kode) })
    .then(r => setStok(r.data || {})).catch(() => {})
  // No. Po.KO dari produksi (jenis produk + TPK penjualan) beserta produksi/terjual/sisa
  const [poko, setPoko] = useState<PoKo[]>([])
  const loadPoko = (jenis = f.jenis_produksi, kode = f.kode_tpk) =>
    api.get<{ data: PoKo[] }>('/industri/po-ko', { params: { jenis_produksi: jenis, ...pTpk(kode) } })
      .then(r => setPoko(r.data.data || [])).catch(() => setPoko([]))
  useEffect(() => {
    api.get('/industri/pembeli-list').then(r => setPembeli(r.data)).catch(() => {})
    loadStok()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini
  useEffect(() => { loadPoko() }, [f.jenis_produksi, f.kode_tpk]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini
  // PO/Kontrak pembeli dari Master → Pembeli (terhubung ke rekap PO & plugin Pemasaran)
  const [poPembeli, setPoPembeli] = useState<Rec[]>([])
  useEffect(() => {
    if (!f.kode_pembeli) { setPoPembeli([]); return }
    api.get<Rec[]>('/industri/po-pembeli', { params: { kode_pembeli: f.kode_pembeli } })
      .then(r => setPoPembeli(r.data || [])).catch(() => setPoPembeli([]))
  }, [f.kode_pembeli])

  const isGerg = f.jenis_produksi === 'gergajian'

  // Volume tiap set ukuran: gergajian dihitung dari dimensi, kecuali diisi
  // manual. Rumusnya sama dengan hasil produksi.
  const volItem = (x: Rec) => {
    const man = Number(x.volume_m3)
    if (man > 0) return man
    if (!isGerg) return 0
    const v = (Number(x.tebal_cm) / 100) * (Number(x.lebar_cm) / 100)
            * Number(x.panjang_m) * Number(x.jumlah_keping)
    return Number.isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
  }
  const totalVol = Math.round(items.reduce((a, x) => a + volItem(x), 0) * 1e4) / 1e4
  const nilai = totalVol * (Number(f.harga_satuan) || 0)

  // Stok diperiksa per kelompok, sesuai isi set ukuran.
  const sj = stok[f.jenis_produksi] || { per_kelompok: {}, total: 0 }
  const perKel = items.reduce((a: Record<string, number>, x: Rec) => {
    const k = x.kelompok_jenis || ''
    a[k] = Math.round(((a[k] || 0) + volItem(x)) * 1e4) / 1e4
    return a
  }, {})
  const kurang = Object.entries(perKel).filter(([k, v]) => {
    if (v <= 0) return false
    const ada = k ? (sj.per_kelompok?.[k] ?? 0) : (sj.total ?? 0)
    return v > ada + 1e-6
  })
  const stokKurang = kurang.length > 0
  const stokTersedia = sj.total ?? 0

  // Alokasi No. Po.KO per set ukuran (sama dengan server): wajib dipilih & sisa harus cukup
  const itemPo = items.map(x => ({ po: (x.no_po_ko_list || []) as string[], kel: x.kelompok_jenis || '', vol: volItem(x) }))
  const alok = alokasiSemua(poko, itemPo)
  const poMasalah = alok.map((a, i) => ({ a, i })).filter(({ a, i }) => bermasalah(a, itemPo[i].vol))

  const save = async () => {
    if (!f.tanggal) return toast.error('Tanggal wajib diisi')
    if (!f.kode_pembeli) return toast.error('Pilih pembeli')
    const isi = items.filter(x => volItem(x) > 0)
    if (!isi.length) return toast.error('Isi minimal 1 set ukuran dengan volume > 0')
    if (poMasalah.length) {
      const { a, i } = poMasalah[0]
      return toast.error(a.kosong ? `Set ukuran ke-${i + 1}: No. Po.KO wajib dipilih`
        : a.salah ? `Set ukuran ke-${i + 1}: ${a.salah}`
        : `Set ukuran ke-${i + 1}: sisa stok No. Po.KO kelompok ${itemPo[i].kel || '-'} tidak cukup (tersedia ${fmtV(a.tersedia)} m³, kurang ${fmtV(a.kurang)} m³)`)
    }
    setSaving(true)
    try {
      await api.post('/industri/penjualan-olahan', {
        ...f,
        items: isi.map(x => ({ ...x, volume_m3: volItem(x) })),
      })
      toast.success(`Penjualan tersimpan · ${isi.length} set ukuran`)
      setF(blank()); setItems([blankItem()]); buangDraf(); loadStok(); loadPoko(); onSaved()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan'); loadPoko() }
    finally { setSaving(false) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <ShoppingCart size={16} style={{ color: 'var(--c-accent)' }} />
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Input Penjualan Produk Olahan</span>
        <button className="btn btn-secondary btn-sm ml-auto" onClick={() => { loadStok(); loadPoko() }} title="Muat ulang stok & No. Po.KO">
          <RefreshCw size={12} /> Stok
        </button>
      </div>

      {/* Stok siap jual — cegah bingung "stok tidak cukup" */}
      <div className="rounded-lg p-2.5 mb-3 flex items-center gap-3 flex-wrap"
        style={{ background: stokKurang ? 'var(--c-danger-bg,var(--t-merah-bg2))' : 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-text2)' }}>STOK SIAP JUAL</span>
        <span className="font-mono font-bold text-sm" style={{ color: stokKurang ? 'var(--c-danger)' : 'var(--c-accent)' }}>
          {fmtV(stokTersedia)} m³
        </span>
        <span style={{ fontSize: 11, color: 'var(--c-text2)' }}>
          ({JENIS_META[f.jenis_produksi]?.label || f.jenis_produksi} · {namaTpk(daftar, f.kode_tpk)})
        </span>
        {isGerg && Object.keys(sj.per_kelompok || {}).length > 0 && (
          <span style={{ fontSize: 11, color: 'var(--c-text3)' }}>
            Rincian: {Object.entries(sj.per_kelompok).map(([k, v]) =>
              `${k === 'RC' ? 'Rimba Campuran' : k} ${fmtV(v)}`).join(' · ')} m³
          </span>
        )}
        {stokKurang && (
          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-danger)' }}>
            ⚠ Melebihi stok: {kurang.map(([k, v]) =>
              `${k || 'tanpa kelompok'} ${fmtV(v)} m³`).join(' · ')}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div>
          <label style={lbl}>Tanggal *</label>
          <input type="date" className="input" value={f.tanggal} onChange={e => set('tanggal', e.target.value)} />
        </div>
        <div>
          <label style={lbl}>TPK *</label>
          <select className="input" value={f.kode_tpk} onChange={e => {
            set('kode_tpk', e.target.value); loadStok(e.target.value)
          }}>
            {daftar.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
        </div>
        <div>
          <label style={lbl}>Jenis Produk *</label>
          <select className="input" value={f.jenis_produksi} onChange={e => {
            const j = e.target.value
            // tanpa pilihan TPK di portal, TPK ikut bawaan jenis produknya
            setF(x => ({ ...x, jenis_produksi: j, kode_tpk: tpk || tpkBawaan(j) }))
            if (!tpk) loadStok(tpkBawaan(j))
          }}>
            {Object.entries(JENIS_META).map(([k, meta]) => <option key={k} value={k}>{meta.label}</option>)}
          </select>
        </div>
        <div className="md:col-span-2">
          <label style={lbl}>Pembeli *</label>
          <select className="input" value={f.kode_pembeli} onChange={e => setF(x => ({ ...x, kode_pembeli: e.target.value, id_po_customer: '' }))}>
            <option value="">— Pilih pembeli —</option>
            {pembeli.map(p => <option key={p.kode_pembeli} value={p.kode_pembeli}>{p.nama_pembeli}</option>)}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
        <div className="md:col-span-2"><label style={lbl}>No. PO/Kontrak Pembeli</label>
          <select className="input" value={f.id_po_customer} disabled={!f.kode_pembeli}
            onChange={e => set('id_po_customer', e.target.value)}>
            <option value="">{!f.kode_pembeli ? '— Pilih pembeli dulu —' : poPembeli.length ? '— Tanpa PO/Kontrak —' : 'Pembeli belum punya PO/Kontrak'}</option>
            {poPembeli.map(p => (
              <option key={p.id} value={p.id}>
                {p.no_po_kontrak}{p.tgl_berakhir ? ` · s/d ${fmtTgl(p.tgl_berakhir)}` : ''}{p.status && p.status !== 'Aktif' ? ` (${p.status})` : ''}
              </option>
            ))}
          </select></div>
        <div><label style={lbl}>No. Dokumen</label>
          <input className="input" value={f.no_dokumen} onChange={e => set('no_dokumen', e.target.value)} placeholder="Nota/Faktur…" /></div>
        <div><label style={lbl}>No. DKO</label>
          <input className="input" value={f.no_dko} onChange={e => set('no_dko', e.target.value)} placeholder="Daftar Kayu Olahan…" /></div>
        <div><label style={lbl}>Harga Satuan (Rp/m³)</label>
          <input type="number" step="1" className="input font-mono" value={f.harga_satuan} onChange={e => set('harga_satuan', e.target.value)} placeholder="0" /></div>
        <div><label style={lbl}>Keterangan</label>
          <input className="input" value={f.keterangan} onChange={e => set('keterangan', e.target.value)} placeholder="Opsional…" /></div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
        <div><label style={lbl}>Tujuan / Loka Bongkar</label>
          <input className="input" value={f.tujuan_bongkar} onChange={e => set('tujuan_bongkar', e.target.value)} placeholder="Nama tujuan / lokasi bongkar…" /></div>
        <div className="md:col-span-2"><label style={lbl}>Alamat Loka Bongkar</label>
          <input className="input" value={f.alamat_bongkar} onChange={e => set('alamat_bongkar', e.target.value)} placeholder="Alamat lengkap lokasi bongkar…" /></div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
        <IsianAngkut h={f} set={set} />
      </div>
      {/* Set ukuran: boleh beberapa kelompok jenis dalam satu dokumen */}
      <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
          <span className="font-bold text-xs uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>
            Set Ukuran yang Dijual
          </span>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={simpanDraf}
              title="Tahan dulu isian ini; belum masuk basis data sampai penjualan disimpan">
              <Save size={13} /> Simpan Sementara
            </button>
            <button className="btn btn-secondary btn-sm" onClick={addI}>
              <Plus size={13} /> Tambah Set Ukuran
            </button>
          </div>
        </div>

        {draf && (
          <div className="rounded-lg p-2.5 mb-2 flex items-center gap-3 flex-wrap text-xs"
            style={{ background: 'var(--t-sky-bg2)', border: '1px solid var(--t-sky-garis)', color: 'var(--t-sky-tx)' }}>
            <span className="font-bold">Draf tertahan</span>
            <span>disimpan {fmtTglSlashJam(draf.waktu)} · belum masuk basis data</span>
            <button className="btn btn-secondary btn-sm ml-auto" onClick={() => {
              buangDraf(); setF(blank()); setItems([blankItem()])
            }}>
              <Trash2 size={13} /> Buang Draf
            </button>
          </div>
        )}

        <div className="space-y-2">
          {items.map((x, i) => (
            <div key={i} className="rounded-lg p-2"
              style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              {isGerg ? (
                <div className="grid grid-cols-2 md:grid-cols-10 gap-2 items-start">
                  <div><label style={lbl}>Kelompok</label>
                    <select className="input" value={x.kelompok_jenis}
                      onChange={e => setI(i, 'kelompok_jenis', e.target.value)}>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select></div>
                  <div><label style={lbl}>Jenis Kayu</label>
                    <input className="input" value={x.jenis_kayu}
                      onChange={e => setI(i, 'jenis_kayu', e.target.value)} placeholder="Meranti…" /></div>
                  <div className="md:col-span-2"><label style={lbl}>No. Po.KO *</label>
                    <PilihPoKo daftar={poko} nilai={x.no_po_ko_list || []} kelompok={x.kelompok_jenis || ''}
                      ubah={v => setI(i, 'no_po_ko_list', v)} hasil={volItem(x) > 0 ? alok[i] : undefined} /></div>
                  <div><label style={lbl}>Tebal (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={x.tebal_cm}
                      onChange={e => setI(i, 'tebal_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Lebar (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={x.lebar_cm}
                      onChange={e => setI(i, 'lebar_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Panjang (m)</label>
                    <input type="number" step="0.01" className="input font-mono" value={x.panjang_m}
                      onChange={e => setI(i, 'panjang_m', e.target.value)} /></div>
                  <div><label style={lbl}>Keping</label>
                    <input type="number" className="input font-mono" value={x.jumlah_keping}
                      onChange={e => setI(i, 'jumlah_keping', e.target.value)} /></div>
                  <div><label style={lbl}>Volume (m³)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={x.volume_m3}
                      onChange={e => setI(i, 'volume_m3', e.target.value)}
                      placeholder={volItem(x) ? fmtV(volItem(x)) : 'auto'}
                      title="Kosongkan = otomatis dari dimensi" /></div>
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-mono font-bold flex-1" style={{ color: 'var(--c-accent)' }}>
                      {fmtV(volItem(x))}
                    </span>
                    <button aria-label="Hapus baris" title="Hapus baris" className="btn btn-secondary btn-sm" onClick={() => rmI(i)}
                      disabled={items.length <= 1}><X size={13} /></button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-6 gap-2 items-start">
                  <div><label style={lbl}>Kelompok</label>
                    <select className="input" value={x.kelompok_jenis}
                      onChange={e => setI(i, 'kelompok_jenis', e.target.value)}>
                      <option value="">Semua kelompok</option>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select></div>
                  <div className="md:col-span-2"><label style={lbl}>No. Po.KO *</label>
                    <PilihPoKo daftar={poko} nilai={x.no_po_ko_list || []} kelompok={x.kelompok_jenis || ''}
                      ubah={v => setI(i, 'no_po_ko_list', v)} hasil={volItem(x) > 0 ? alok[i] : undefined} /></div>
                  <div><label style={lbl}>Berat (ton)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={x.berat_ton}
                      onChange={e => setI(i, 'berat_ton', e.target.value)} placeholder="0" /></div>
                  <div><label style={lbl}>Volume (m³) *</label>
                    <input type="number" step="0.0001" className="input font-mono" value={x.volume_m3}
                      onChange={e => setI(i, 'volume_m3', e.target.value)} placeholder="0" /></div>
                  <div className="flex justify-end">
                    <button className="btn btn-secondary btn-sm" onClick={() => rmI(i)}
                      disabled={items.length <= 1}><X size={13} /> Hapus</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
        <RingkasanPoKo daftar={poko} items={itemPo} hasil={alok} />
      </div>

      <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="text-xs flex gap-4 flex-wrap" style={{ color: 'var(--c-text2)' }}>
          <span>Total Volume: <span className="font-mono font-bold" style={{ color: 'var(--c-text)' }}>{fmtV(totalVol)} m³</span></span>
          <span>Nilai: <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{nilai > 0 ? `Rp ${fmtN(Math.round(nilai))}` : '-'}</span></span>
        </div>
        {poMasalah.length > 0 && (
          <span className="text-xs font-bold" style={{ color: 'var(--c-danger)' }}>
            ⚠ {poMasalah.length} set ukuran: No. Po.KO belum dipilih / kelompok tidak sesuai / sisa stok kelompok tidak cukup — belum bisa disimpan
          </span>
        )}
        <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || poMasalah.length > 0 || !bisaTulis}>
          {saving ? <RefreshCw size={13} className="animate-spin" /> : <><Save size={13} /> Simpan</>}
        </button>
      </div>
    </div>
  )
}

function PenjualanList({ refreshKey, onChanged, rentang = {}, onRentang }: {
  refreshKey: number
  onChanged: () => void
  rentang?: Rentang
  onRentang: (r: Rentang) => void
}) {
  const konfirmasi = useConfirm()
  const { tpk } = useTpk()
  const bisaTulis = useBisaTulis()
  const [d, setD] = useState<DaftarHalaman<PenjualanOlahanRow> | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [del, setDel] = useState<number | null>(null)
  const [rinci, setRinci] = useState<Rec | null>(null)      // {header, items}
  const [muatRinci, setMuatRinci] = useState(false)

  const buka = async (id: number) => {
    setMuatRinci(true)
    try {
      const { data } = await api.get(`/industri/penjualan-olahan/${id}`)
      setRinci(data)
    } catch { toast.error('Gagal memuat rincian penjualan') }
    finally { setMuatRinci(false) }
  }

  useEffect(() => {
    setLoading(true)
    api.get<DaftarHalaman<PenjualanOlahanRow>>('/industri/penjualan-olahan', { params: pTgl(rentang, pTpk(tpk, { page, per_page: 25 })) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat penjualan'))
      .finally(() => setLoading(false))
  }, [page, refreshKey, rentang.dari, rentang.ke]) // eslint-disable-line react-hooks/exhaustive-deps -- tab dipasang ulang saat TPK berganti; rentang diwakili rentang.dari/ke

  useEffect(() => { setPage(1) }, [rentang.dari, rentang.ke])

  const hapus = async (id: number) => {
    if (!await konfirmasi({ title: 'Hapus penjualan',
        message: 'Hapus penjualan produk olahan ini?', confirmText: 'Ya, hapus' })) return
    setDel(id)
    try {
      await api.delete(`/industri/penjualan-olahan/${id}`)
      toast.success('Data dihapus'); onChanged()
    } catch { toast.error('Gagal menghapus') }
    finally { setDel(null) }
  }

  if (loading && !d) return <Loading />
  const rows = d?.data || []
  const pg = d?.pagination ?? { page: 1, per_page: 50, total: 0, total_pages: 1 }

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
          Riwayat Penjualan <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>· {fmtN(pg.total)} transaksi</span>
        </span>
      </div>
      {onRentang && (
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <FilterTanggal nilai={rentang} onUbah={onRentang} label="Tanggal penjualan" />
        </div>
      )}
      <div className="overflow-x-auto">
        <KpiStrip items={[
          { label: 'Transaksi', ikon: ShoppingCart, warna: 'var(--c-accent2)', nilai: fmtN(rows.length) },
          { label: 'Volume Terjual', nilai: `${fmtV(rows.reduce((a: number, r: Rec) => a + (Number(r.volume_m3) || 0), 0))} m³`, warna: 'var(--c-danger)' },
        ]} />
        <TabelAtribut
          judul="Penjualan produk olahan" kunciBaris="id" kosong="Belum ada penjualan produk"
          kolom={[
    { kunci: 'tanggal', label: 'Tanggal', lebar: 95, format: v => v ? fmtTgl(v) : '' },
    { kunci: 'jenis_produksi', label: 'Jenis', lebar: 110, format: v => JENIS_META[v]?.label || v },
    { kunci: 'no_dokumen', label: 'No. Dok', lebar: 140 },
    { kunci: 'no_dko', label: 'No. DKO', lebar: 130 },
    { kunci: 'no_po_customer', label: 'No. PO/Kontrak', lebar: 140 },
    { kunci: 'pembeli', label: 'Pembeli', lebar: 200, nilai: r => r.pembeli || r.kode_pembeli || '' },
    { kunci: 'tujuan_bongkar', label: 'Tujuan Bongkar', lebar: 180 },
    { kunci: 'jenis_kendaraan', label: 'Kendaraan', lebar: 100 },
    { kunci: 'identitas_alat_angkut', label: 'Identitas Alat Angkut', lebar: 130 },
    { kunci: 'nama_driver', label: 'Pengemudi', lebar: 120 },
    { kunci: 'volume_m3', label: 'Volume (m³)', lebar: 105, num: true, nilai: r => Number(r.volume_m3) || 0, format: fmtV, jumlah: true, labelJumlah: 'Volume' },
    { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button className="ta-alat" onClick={() => buka(r.id)} title="Rincian set ukuran"><Eye size={12} /></button>
          <button className="ta-alat" disabled={del === r.id || !bisaTulis} onClick={() => hapus(r.id)} title="Hapus" style={{ color: 'var(--c-danger)' }}>
            {del === r.id ? <RefreshCw size={12} className="animate-spin" /> : <Trash2 size={12} />}
          </button>
        </span>) },
  ]}
          baris={rows}
          onKlikGanda={r => buka(r.id)}
        />
      </div>
      {pg.total_pages > 1 && (
        <div className="flex items-center justify-center gap-2 p-3" style={{ borderTop: '1px solid var(--c-border)' }}>
          <button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Sebelumnya</button>
          <span className="text-xs" style={{ color: 'var(--c-text2)' }}>{page} / {pg.total_pages}</span>
          <button className="btn btn-secondary btn-sm" disabled={page >= pg.total_pages} onClick={() => setPage(p => p + 1)}>Berikutnya</button>
        </div>
      )}
      {muatRinci && (
        <div className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,.35)' }}>
          <RefreshCw size={22} className="animate-spin" style={{ color: '#fff' }} />
        </div>
      )}
      {rinci && <PenjualanDetailModal d={rinci} onClose={() => setRinci(null)} onChanged={onChanged} />}
    </div>
  )
}

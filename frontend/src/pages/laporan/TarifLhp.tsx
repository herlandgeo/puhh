/**
 * Tarif PSDH/DR per No. LHP × spesies × sortimen (tabel `t_tarif_psdh_lhp`, migrasi 0057).
 *
 * Harga satuan di tiap dokumen LHP bisa berbeda walau tahunnya sama, jadi tarif diisi per LHP.
 * LHP/spesies yang belum diisi = estimasi kosong (tidak ditebak). Dipakai di
 * Master → Tarif PSDH/DR (tab Per No. LHP) dan Laporan → PSDH/DR (Tarif & Bayar per LHP).
 */
import { useState, useEffect, useMemo, type Dispatch, type SetStateAction } from 'react'
import { Copy, CalendarRange, Eraser, Download, Upload } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import Spinner, { Modal } from '../../components/Spinner'
import { unduhBerkas } from '../../utils/preview'
import { fmtVol, fmtRp, fmtNum, fmtTglSlash } from '../../utils/fmt'
import type { Rec } from '../../types/data'

export interface IsiTarif { psdh_rp: string; dr_nilai: string; dr_mata_uang: string; kurs_usd: string }
export type PetaTarif = Record<string, IsiTarif>

const KURS_USD = 16000
const KOSONG: IsiTarif = { psdh_rp: '', dr_nilai: '', dr_mata_uang: 'IDR', kurs_usd: '' }

/** Kunci baris = spesies (tak peka huruf/spasi tepi) + sortimen, sama dengan backend. */
export const kunciTarif = (r: Rec) => `${String(r.jenis ?? '').trim().toLowerCase()}|${r.sortimen}`

const teks = (v: unknown) => (v == null ? '' : String(v))

/** Isian awal form dari rincian LHP (`/laporan/psdh/lhp-detail`). */
export function tarifDariRincian(rows: Rec[]): PetaTarif {
  const p: PetaTarif = {}
  for (const r of rows) {
    p[kunciTarif(r)] = r.tarif_source === 'lhp'
      ? { psdh_rp: teks(r.tarif_psdh_rp), dr_nilai: teks(r.tarif_dr_nilai),
          dr_mata_uang: r.tarif_dr_mata_uang || 'IDR', kurs_usd: teks(r.tarif_kurs_usd) }
      : { ...KOSONG }
  }
  return p
}

const sama = (a?: IsiTarif, b?: IsiTarif) =>
  (a?.psdh_rp ?? '') === (b?.psdh_rp ?? '') && (a?.dr_nilai ?? '') === (b?.dr_nilai ?? '') &&
  (a?.dr_mata_uang ?? 'IDR') === (b?.dr_mata_uang ?? 'IDR') &&
  ((a?.dr_mata_uang === 'USD' ? a?.kurs_usd : '') ?? '') === ((b?.dr_mata_uang === 'USD' ? b?.kurs_usd : '') ?? '')

export const tarifBerubah = (awal: PetaTarif, kini: PetaTarif) =>
  Object.keys(kini).some(k => !sama(awal[k], kini[k]))

/** Simpan seluruh tarif LHP (baris kosong = hapus tarif kombinasi itu). */
export async function simpanTarifLhp(noLhp: string, rows: Rec[], tarif: PetaTarif) {
  const daftar = rows.filter(r => r.jenis).map(r => {
    const t = tarif[kunciTarif(r)] || KOSONG
    return { jenis: r.jenis, sortimen: r.sortimen, psdh_rp: t.psdh_rp, dr_nilai: t.dr_nilai,
             dr_mata_uang: t.dr_mata_uang, kurs_usd: t.dr_mata_uang === 'USD' ? t.kurs_usd : '' }
  })
  const { data } = await api.put('/laporan/psdh/tarif-lhp', { no_lhp: noLhp, tarif: daftar })
  return data as { disimpan: number; dihapus: number; menunggu_persetujuan?: boolean }
}

/** Bulat ke rupiah dengan aturan yang sama dengan backend (ties-to-even). */
const bulatGenap = (x: number) => {
  const b = Math.round(x)
  return Math.abs(x % 1) === 0.5 && b % 2 !== 0 ? b - 1 : b
}

const angka = (s: string) => (s.trim() === '' ? null : Number(s))

/** Estimasi satu baris dari isian form (null = tarif belum diisi). */
export function estimasiBaris(vol: number, t?: IsiTarif): { psdh: number | null; dr: number | null } {
  const psdh = t ? angka(t.psdh_rp) : null
  const dr = t ? angka(t.dr_nilai) : null
  if (psdh == null && dr == null) return { psdh: null, dr: null }
  const kurs = t?.dr_mata_uang === 'USD' ? (Number(t.kurs_usd) > 0 ? Number(t.kurs_usd) : KURS_USD) : 1
  return { psdh: bulatGenap(vol * (psdh ?? 0)), dr: bulatGenap(vol * (dr ?? 0) * kurs) }
}

const tahunDari = (v: unknown) => {
  const d = new Date(String(v ?? ''))
  return Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear()
}

/**
 * Tabel isian tarif satu LHP: spesies × sortimen dengan volume, tarif satuan, dan estimasi
 * langsung. Alat bantu: salin dari LHP lain (kombinasi yang sama), isi dari tarif tahunan.
 */
export function TabelTarifLhp({ noLhp, rows, tarif, setTarif, bisaEdit, lhpList = [] }: {
  noLhp: string
  rows: Rec[]
  tarif: PetaTarif
  setTarif: Dispatch<SetStateAction<PetaTarif>>
  bisaEdit: boolean
  lhpList?: Rec[]
}) {
  const [salinDari, setSalinDari] = useState('')
  const [sibuk, setSibuk] = useState(false)

  const ubah = (k: string, f: keyof IsiTarif, v: string) =>
    setTarif(p => ({ ...p, [k]: { ...(p[k] || KOSONG), [f]: v } }))

  const est = useMemo(() => rows.map(r => estimasiBaris(Number(r.volume_m3) || 0, tarif[kunciTarif(r)])), [rows, tarif])
  const total = est.reduce((a, e) => ({
    psdh: e.psdh == null ? a.psdh : (a.psdh ?? 0) + e.psdh,
    dr: e.dr == null ? a.dr : (a.dr ?? 0) + e.dr,
  }), { psdh: null as number | null, dr: null as number | null })
  const terisi = est.filter(e => e.psdh != null).length

  /** Terapkan peta sumber ke baris yang cocok; `timpa=false` hanya mengisi yang kosong. */
  const terapkan = (sumber: Record<string, IsiTarif>, timpa: boolean, asal: string) => {
    let n = 0
    const baru = { ...tarif }
    for (const r of rows) {
      const k = kunciTarif(r)
      const s = sumber[k]
      if (!s) continue
      const kini = tarif[k]
      if (!timpa && kini && (kini.psdh_rp !== '' || kini.dr_nilai !== '')) continue
      baru[k] = { ...s }
      n++
    }
    setTarif(baru)
    if (n) toast.success(`${n} baris diisi dari ${asal}`)
    else toast(`Tidak ada spesies × sortimen yang cocok di ${asal}`)
  }

  const salin = async () => {
    if (!salinDari) return
    setSibuk(true)
    try {
      const { data } = await api.get('/laporan/psdh/lhp-detail', { params: { no_lhp: salinDari } })
      const sumber = tarifDariRincian(data.rows.filter((r: Rec) => r.tarif_source === 'lhp'))
      terapkan(sumber, true, salinDari)
    } catch (e) { tampilGalat(e, 'Gagal memuat tarif LHP sumber') }
    finally { setSibuk(false) }
  }

  const dariTahunan = async () => {
    setSibuk(true)
    try {
      const { data } = await api.get<Rec[]>('/master/tarif-psdh')
      const tahun = tahunDari(rows[0]?.tanggal_lhp)
      // tarif tahunan terbaru dengan tahun berlaku ≤ tahun LHP, per nama spesies × sortimen
      const terbaik: Record<string, Rec> = {}
      for (const t of data) {
        if (Number(t.tahun_berlaku) > tahun) continue
        const k = `${String(t.nama_jenis ?? '').trim().toLowerCase()}|${t.sortimen}`
        if (!terbaik[k] || Number(t.tahun_berlaku) > Number(terbaik[k].tahun_berlaku)) terbaik[k] = t
      }
      const sumber: PetaTarif = {}
      for (const [k, t] of Object.entries(terbaik)) {
        sumber[k] = { psdh_rp: teks(t.psdh_rp), dr_nilai: teks(t.dr_nilai), dr_mata_uang: t.dr_mata_uang || 'IDR', kurs_usd: teks(t.kurs_usd) }
      }
      terapkan(sumber, false, `tarif tahunan ≤ ${tahun}`)
    } catch { toast.error('Gagal memuat tarif tahunan') }
    finally { setSibuk(false) }
  }

  const kosongkan = () => setTarif(p => {
    const baru = { ...p }
    for (const r of rows) baru[kunciTarif(r)] = { ...KOSONG }
    return baru
  })

  const sumberSalin = lhpList.filter(l => l.no_lhp !== noLhp && Number(l.tarif_terisi) > 0)

  return (
    <div className="space-y-2">
      {bisaEdit && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select className="input w-auto max-w-80 text-xs font-mono" value={salinDari} onChange={e => setSalinDari(e.target.value)}>
            <option value="">— Salin tarif dari LHP lain —</option>
            {sumberSalin.map(l => <option key={l.no_lhp} value={l.no_lhp}>{l.no_lhp}</option>)}
          </select>
          <button className="btn btn-secondary btn-sm" onClick={salin} disabled={!salinDari || sibuk}><Copy size={13}/> Salin</button>
          <button className="btn btn-secondary btn-sm" onClick={dariTahunan} disabled={sibuk}
            title="Isi baris yang masih kosong dari Master → Tarif Tahunan (acuan)">
            <CalendarRange size={13}/> Isi kosong dari tarif tahunan
          </button>
          <button className="btn btn-secondary btn-sm" onClick={kosongkan} disabled={sibuk}><Eraser size={13}/> Kosongkan</button>
          <span className="ml-auto" style={{ color: 'var(--c-text2)' }}>{terisi}/{rows.length} baris bertarif</span>
        </div>
      )}
      <div className="border rounded overflow-auto max-h-[46vh]" style={{ borderColor: 'var(--c-border)' }}>
        <table className="tbl">
          <thead className="sticky top-0 z-10" style={{ background: 'var(--c-surface2)' }}>
            <tr>
              <th>Spesies</th><th>Sortimen</th><th className="num">Batang</th><th className="num">Volume (m³)</th>
              <th className="num">PSDH (Rp/m³)</th><th className="num">DR /m³</th><th>Mata uang DR</th>
              <th className="num">Est. PSDH</th><th className="num">Est. DR</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const k = kunciTarif(r)
              const t = tarif[k] || KOSONG
              const e = est[i]
              const bisa = bisaEdit && !!r.jenis
              return (
                <tr key={k + i} style={e.psdh == null ? { background: 'color-mix(in srgb, var(--c-warn, #f59e0b) 8%, transparent)' } : undefined}>
                  <td className="text-xs">{r.jenis || <i style={{ color: 'var(--c-text3)' }}>(tanpa spesies)</i>}</td>
                  <td className="text-xs font-mono">{r.sortimen}</td>
                  <td className="num font-mono text-xs">{fmtNum(r.jumlah_batang)}</td>
                  <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                  <td className="num">
                    {bisa
                      ? <input type="number" step="0.01" min="0" className="input font-mono text-xs w-28 text-right py-0.5"
                          value={t.psdh_rp} placeholder="-" onChange={ev => ubah(k, 'psdh_rp', ev.target.value)} />
                      : <span className="font-mono text-xs">{t.psdh_rp === '' ? '-' : fmtNum(t.psdh_rp, 2)}</span>}
                  </td>
                  <td className="num">
                    {bisa
                      ? <input type="number" step="0.01" min="0" className="input font-mono text-xs w-28 text-right py-0.5"
                          value={t.dr_nilai} placeholder="-" onChange={ev => ubah(k, 'dr_nilai', ev.target.value)} />
                      : <span className="font-mono text-xs">{t.dr_nilai === '' ? '-' : fmtNum(t.dr_nilai, 2)}</span>}
                  </td>
                  <td className="text-xs">
                    {bisa ? (
                      <span className="flex items-center gap-1">
                        <select className="input text-xs w-auto py-0.5" value={t.dr_mata_uang} onChange={ev => ubah(k, 'dr_mata_uang', ev.target.value)}>
                          <option value="IDR">IDR</option><option value="USD">USD</option>
                        </select>
                        {t.dr_mata_uang === 'USD' && (
                          <input type="number" step="0.01" min="0" className="input font-mono text-xs w-20 py-0.5" title="Kurs USD → Rp (kosong = 16.000)"
                            value={t.kurs_usd} placeholder="kurs" onChange={ev => ubah(k, 'kurs_usd', ev.target.value)} />
                        )}
                      </span>
                    ) : <>{t.dr_mata_uang}{t.dr_mata_uang === 'USD' && t.kurs_usd ? ` @${fmtNum(t.kurs_usd)}` : ''}</>}
                  </td>
                  <td className="num font-mono text-xs">{fmtRp(e.psdh)}</td>
                  <td className="num font-mono text-xs">{fmtRp(e.dr)}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="font-bold" style={{ background: 'var(--c-surface2)' }}>
              <td colSpan={2} className="text-xs">TOTAL</td>
              <td className="num font-mono text-xs">{fmtNum(rows.reduce((a, r) => a + (Number(r.jumlah_batang) || 0), 0))}</td>
              <td className="num font-mono text-xs">{fmtVol(rows.reduce((a, r) => a + (Number(r.volume_m3) || 0), 0))}</td>
              <td colSpan={3}/>
              <td className="num font-mono text-xs">{fmtRp(total.psdh)}</td>
              <td className="num font-mono text-xs">{fmtRp(total.dr)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {terisi < rows.length && (
        <div className="text-[11px]" style={{ color: 'var(--c-text2)' }}>
          Baris berwarna belum bertarif → estimasinya kosong (tidak ditebak). Isi sesuai harga satuan di dokumen LHP.
        </div>
      )}
    </div>
  )
}

/** Ambil rincian satu LHP + isian awal tarifnya. */
export function useRincianLhp(noLhp: string) {
  const [detail, setDetail] = useState<Rec | null>(null)
  const [tarif, setTarif] = useState<PetaTarif>({})
  const [awal, setAwal] = useState<PetaTarif>({})
  const [memuat, setMemuat] = useState(false)
  const muat = async (no = noLhp) => {
    setDetail(null)
    if (!no) return null
    setMemuat(true)
    try {
      const { data } = await api.get('/laporan/psdh/lhp-detail', { params: { no_lhp: no } })
      const t = tarifDariRincian(data.rows)
      setDetail(data); setTarif(t); setAwal(t)
      return data as Rec
    } catch (e) { tampilGalat(e, 'Gagal memuat rincian LHP'); return null }
    finally { setMemuat(false) }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { muat(noLhp) }, [noLhp])
  return { detail, tarif, setTarif, awal, memuat, muat }
}

// ── Unggah Excel tarif per LHP ───────────────────────────────

/** URL laporan/rekap PSDH/DR per LHP (Excel 3 lembar) — dipakai Ekspor & Pratinjau. */
export function urlLaporanPsdh(p: { tahun?: string; status?: string; no_lhp?: string }) {
  const q = new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][])
  return `/api/laporan/psdh/download${q.toString() ? `?${q}` : ''}`
}

const STATUS_BADGE: Record<string, [string, string]> = {
  baru: ['badge-blue', 'Baru'], ubah: ['badge-amber', 'Diubah'], sama: ['badge-gray', 'Sama'],
}

/**
 * Pop-up unggah Excel: (1) unduh templat (LHP ini / belum lengkap / semua, opsional per tahun),
 * (2) pilih berkas → diperiksa server TANPA menulis (status baru/diubah/sama + galat per baris),
 * (3) Simpan — semua baris ditulis dalam satu transaksi; bila ada galat tidak ada yang disimpan.
 */
export function ModalUnggahTarif({ onClose, onSaved, noLhp = '' }: { onClose: () => void; onSaved: () => void; noLhp?: string }) {
  const tahunIni = new Date().getFullYear()
  const [lingkup, setLingkup] = useState(noLhp ? 'lhp' : 'belum')
  const [tahun, setTahun] = useState('')
  const [berkas, setBerkas] = useState<File | null>(null)
  const [hasil, setHasil] = useState<Rec | null>(null)
  const [galatSimpan, setGalatSimpan] = useState<Rec[] | null>(null)
  const [sibuk, setSibuk] = useState<'' | 'templat' | 'periksa' | 'simpan'>('')

  const unduhTemplat = async () => {
    const q = new URLSearchParams()
    if (lingkup === 'lhp') q.set('no_lhp', noLhp)
    else q.set('lingkup', lingkup)
    if (tahun && lingkup !== 'lhp') q.set('tahun', tahun)
    setSibuk('templat')
    try { await unduhBerkas(`/api/laporan/psdh/tarif-lhp/template?${q}`) }
    finally { setSibuk('') }
  }

  const kirim = (f: File, uji: boolean) => {
    const fd = new FormData(); fd.append('file', f)
    return api.post(`/laporan/psdh/tarif-lhp/upload${uji ? '?uji=1' : ''}`, fd,
      { headers: { 'Content-Type': 'multipart/form-data' }, noSuccessToast: true })
  }

  const periksa = async (f: File | null) => {
    setBerkas(f); setHasil(null); setGalatSimpan(null)
    if (!f) return
    setSibuk('periksa')
    try { const { data } = await kirim(f, true); setHasil(data) }
    catch { setBerkas(null) }
    finally { setSibuk('') }
  }

  const simpan = async () => {
    if (!berkas) return
    setSibuk('simpan')
    try {
      const { data } = await kirim(berkas, false)
      if (data.menunggu_persetujuan) {
        toast('Unggahan diajukan — menunggu persetujuan', { icon: '⏳' })
        onSaved()
        return
      }
      const r = data.ringkas
      toast.success(`Tersimpan: ${r.baru} tarif baru · ${r.ubah} diubah · ${r.lhp} LHP`
        + (r.bayar_lhp ? ` · pembayaran ${r.bayar_lhp} LHP` : ''))
      onSaved()
    } catch (e) { setGalatSimpan(e.response?.data?.errors || null) }
    finally { setSibuk('') }
  }

  const r = hasil?.ringkas
  const galat: Rec[] = galatSimpan || hasil?.errors || []
  const adaPerubahan = !!r && (r.baru + r.ubah + (r.bayar_lhp || 0)) > 0
  const bayar: Rec[] = hasil?.bayar || []
  const baris: Rec[] = (hasil?.baris || []).filter((b: Rec) => b.status !== 'sama')
  const pilihanLingkup: [string, string][] = [...(noLhp ? [['lhp', 'LHP ini saja'] as [string, string]] : []), ['belum', 'LHP belum lengkap'], ['semua', 'Semua LHP']]

  return (
    <Modal open title="Unggah Excel Tarif PSDH/DR per No. LHP" onClose={onClose} width="max-w-6xl">
      <div className="space-y-3">
        <div className="card p-3 space-y-2" style={{ background: 'var(--c-surface2)' }}>
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--c-text2)' }}>1 · Unduh templat</div>
          <div className="flex flex-wrap items-end gap-3 text-xs">
            <div className="flex flex-wrap gap-1">
              {pilihanLingkup.map(([k, l]) => (
                <button key={k} className={`btn btn-sm ${lingkup === k ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setLingkup(k)}>{l}</button>
              ))}
            </div>
            {lingkup !== 'lhp' && (
              <label className="flex items-center gap-1">Tahun LHP
                <select className="input w-auto text-xs py-1" value={tahun} onChange={e => setTahun(e.target.value)}>
                  <option value="">Semua tahun</option>
                  {Array.from({ length: 6 }, (_, i) => tahunIni - i).map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </label>
            )}
            <button className="btn btn-secondary btn-sm" onClick={unduhTemplat} disabled={!!sibuk}>
              {sibuk === 'templat' ? <Spinner size={13}/> : <Download size={13}/>} Unduh templat
            </button>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--c-text2)' }}>
            Templat sudah berisi No. LHP, spesies, sortimen, batang &amp; volume (tarif yang sudah ada ikut tertulis).
            Isi kolom PSDH, DR, Mata Uang &amp; Kurs; jangan ubah No. LHP, Spesies, Sortimen. Baris tanpa PSDH &amp; DR tidak mengubah tarif.
            NTPN &amp; Tanggal Bayar (dd/mm/yyyy) berlaku untuk seluruh No. LHP — cukup isi satu baris per LHP; sel kosong = tidak diubah.
          </div>
        </div>

        <div className="card p-3 space-y-2" style={{ background: 'var(--c-surface2)' }}>
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--c-text2)' }}>2 · Pilih berkas yang sudah diisi</div>
          <div className="flex items-center gap-2 text-xs">
            <label className="btn btn-secondary btn-sm cursor-pointer">
              <Upload size={13}/> Pilih berkas .xlsx
              <input type="file" accept=".xlsx" className="hidden" onChange={e => { periksa(e.target.files?.[0] || null); e.target.value = '' }} />
            </label>
            {berkas && <span className="font-mono">{berkas.name}</span>}
            {sibuk === 'periksa' && <><Spinner size={13}/> Memeriksa…</>}
          </div>
        </div>

        {r && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2 text-xs items-center">
              <span className="badge badge-blue">{r.baru} baru</span>
              <span className="badge badge-amber">{r.ubah} diubah</span>
              <span className="badge badge-gray">{r.sama} sama</span>
              <span className="badge badge-gray">{r.dilewati} dilewati (kosong)</span>
              {!!r.bayar_lhp && <span className="badge badge-teal">pembayaran {r.bayar_lhp} LHP</span>}
              <span className={`badge ${galat.length ? 'badge-red' : 'badge-green'}`}>{galat.length} galat</span>
              <span className="ml-auto">{r.lhp} LHP · Est. PSDH <b>{fmtRp(r.estimasi_psdh)}</b> · Est. DR <b>{fmtRp(r.estimasi_dr)}</b></span>
            </div>
            {galat.length > 0 && (
              <div className="border rounded overflow-auto max-h-40" style={{ borderColor: 'var(--c-danger)' }}>
                <table className="tbl">
                  <thead><tr><th className="num">Baris</th><th>No. LHP</th><th>Spesies</th><th>Masalah</th></tr></thead>
                  <tbody>
                    {galat.map((g, i) => (
                      <tr key={i}>
                        <td className="num font-mono text-xs">{g.row}</td>
                        <td className="font-mono text-xs">{g.no_lhp}</td>
                        <td className="text-xs">{g.jenis}</td>
                        <td className="text-xs" style={{ color: 'var(--c-danger)' }}>{g.error}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {baris.length > 0 && (
              <div className="border rounded overflow-auto max-h-[38vh]" style={{ borderColor: 'var(--c-border)' }}>
                <table className="tbl">
                  <thead className="sticky top-0" style={{ background: 'var(--c-surface2)' }}>
                    <tr><th>Status</th><th>No. LHP</th><th>Spesies</th><th>Sortimen</th><th className="num">Volume (m³)</th>
                      <th className="num">PSDH (Rp/m³)</th><th className="num">DR /m³</th><th className="num">Est. PSDH</th><th className="num">Est. DR</th></tr>
                  </thead>
                  <tbody>
                    {baris.map((b, i) => {
                      const [kls, lbl] = STATUS_BADGE[b.status] || ['badge-gray', b.status]
                      const lama = b.lama
                      const nilai = (baru: number, lm: number | undefined) => (
                        <>{lama && lm !== baru && <span style={{ color: 'var(--c-text3)', textDecoration: 'line-through' }}>{fmtNum(lm, 2)} </span>}{fmtNum(baru, 2)}</>
                      )
                      return (
                        <tr key={i}>
                          <td><span className={`badge ${kls}`}>{lbl}</span></td>
                          <td className="font-mono text-xs">{b.no_lhp}</td>
                          <td className="text-xs">{b.jenis}</td>
                          <td className="text-xs font-mono">{b.sortimen}</td>
                          <td className="num font-mono text-xs">{fmtVol(b.volume_m3)}</td>
                          <td className="num font-mono text-xs">{nilai(b.psdh_rp ?? 0, lama?.psdh_rp)}</td>
                          <td className="num font-mono text-xs">{nilai(b.dr_nilai ?? 0, lama?.dr_nilai)}{b.dr_mata_uang === 'USD' ? ' USD' : ''}</td>
                          <td className="num font-mono text-xs">{fmtRp(b.estimasi_psdh)}</td>
                          <td className="num font-mono text-xs">{fmtRp(b.estimasi_dr)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {bayar.length > 0 && (
              <div className="border rounded overflow-auto max-h-40" style={{ borderColor: 'var(--c-border)' }}>
                <table className="tbl">
                  <thead className="sticky top-0" style={{ background: 'var(--c-surface2)' }}>
                    <tr><th>Status</th><th>No. LHP</th><th>NTPN PSDH</th><th>Tanggal Bayar PSDH</th><th>NTPN DR</th><th>Tanggal Bayar DR</th></tr>
                  </thead>
                  <tbody>
                    {bayar.map((b, i) => {
                      const [kls, lbl] = STATUS_BADGE[b.status] || ['badge-gray', b.status]
                      const sel = (k: string, tgl = false) => {
                        const baru = b.baru?.[k], lama = b.lama?.[k]
                        const t = (v: string | null) => (v ? (tgl ? fmtTglSlash(v) : v) : '-')
                        return <>{lama && lama !== baru && <span style={{ color: 'var(--c-text3)', textDecoration: 'line-through' }}>{t(lama)} </span>}{t(baru)}</>
                      }
                      return (
                        <tr key={i}>
                          <td><span className={`badge ${kls}`}>{lbl}</span></td>
                          <td className="font-mono text-xs">{b.no_lhp}</td>
                          <td className="font-mono text-xs">{sel('ntpn_psdh')}</td>
                          <td className="text-xs">{sel('tanggal_psdh', true)}</td>
                          <td className="font-mono text-xs">{sel('ntpn_dr')}</td>
                          <td className="text-xs">{sel('tanggal_dr', true)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!galat.length && !adaPerubahan && <div className="text-xs" style={{ color: 'var(--c-text2)' }}>Tidak ada perubahan: semua tarif &amp; pembayaran di berkas sama dengan yang tersimpan.</div>}
            {galat.length > 0 && <div className="text-xs" style={{ color: 'var(--c-danger)' }}>Perbaiki baris bermasalah di Excel lalu pilih berkasnya lagi. Selama masih ada galat, tidak ada yang disimpan.</div>}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1 border-t border-[var(--c-border)]">
          <button className="btn btn-secondary" onClick={onClose}>Tutup</button>
          <button className="btn btn-primary" onClick={simpan} disabled={!!sibuk || !r || galat.length > 0 || !adaPerubahan}>
            {sibuk === 'simpan' ? <><Spinner size={14}/> Menyimpan…</> : `Simpan ${r ? r.baru + r.ubah : 0} tarif${r?.bayar_lhp ? ` + pembayaran ${r.bayar_lhp} LHP` : ''}`}
          </button>
        </div>
      </div>
    </Modal>
  )
}

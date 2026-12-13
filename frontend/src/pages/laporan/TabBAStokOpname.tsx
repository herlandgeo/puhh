/**
 * BA Stok Opname — Berita Acara Pemeriksaan Stock Opname (formulir ITCI.FRM.PUH.01.12.00).
 *
 * Angka (stok SO tahun lalu, LHP, SKSHHK, stok per lokasi, PSDH/DR, daftar persediaan) dihitung
 * backend dari data; layar ini hanya mengisi bagian yang tidak ada di data (tanggal & tempat BA,
 * surat tugas, SK RKT, target RKTPH, tim pemeriksa, pimpinan) — disimpan per tahun SO.
 */
import { useEffect, useState } from 'react'
import { ClipboardCheck, FileSpreadsheet, Plus, RefreshCw, Save, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import { fmtInt, fmtRp, fmtVol } from '../../utils/fmt'
import { tahunOptions } from '../../utils/tahun'
import { unduhBerkas } from '../../utils/preview'
import { useAuth } from '../../hooks/useAuth'
import KpiStrip from '../../components/KpiStrip'
import TombolPratinjau from '../../components/TombolPratinjau'
import Spinner, { Field } from '../../components/Spinner'

interface Orang { nama: string; jabatan: string }
interface Target { uraian: string; luas: number | string | null; pohon: number | string | null; volume: number | string | null }
interface Isian {
  tanggal_ba: string; tempat: string; nomor_surat_tugas: string; tanggal_surat_tugas: string
  pemberi_tugas: string; wilayah: string; sk_nomor: string; sk_tanggal: string; sk_masa_berlaku: string
  camp: string; target: Target[]; tim: Orang[]; pimpinan: Orang[]; kesimpulan: string
}
interface Jumlah { pcs: number; vol: number; vol_batang: number; vol_non_batang: number }
interface Ringkasan {
  so_awal: Jumlah; lhp: Jumlah; keluar: Jumlah; bucking: Jumlah; afkir: Jumlah; stok_akhir: Jumlah; belum_lhp: Jumlah
  stok_akhir_lama: Jumlah; stok_akhir_baru: Jumlah
  per_tpk: { kode_tpk: string; nama_tpk: string; stok: Jumlah }[]
  psdh: { kewajiban_psdh: number; kewajiban_dr: number; bayar_psdh: number; bayar_dr: number; volume_lhp: number; lhp_tanpa_tarif: string[] }
}
interface Jawaban { tahun: number; isian: Isian; tersimpan: boolean; tahun_lama: number[]; ringkasan: Ringkasan }

const url = (tahun: number) => `/api/laporan/ba-stok-opname/download?tahun=${tahun}`

/** SO dilakukan awal tahun berikutnya: Januari–Maret bawaan = tahun lalu. */
function tahunBawaan() {
  const n = new Date()
  return n.getMonth() < 3 ? n.getFullYear() - 1 : n.getFullYear()
}

export function TabBAStokOpname() {
  const { hasRole } = useAuth()
  const bisaUbah = hasRole('operator')
  const [tahun, setTahun] = useState(tahunBawaan())
  const [data, setData] = useState<Jawaban | null>(null)
  const [isian, setIsian] = useState<Isian | null>(null)
  const [loading, setLoading] = useState(false)
  const [simpan, setSimpan] = useState(false)
  const [berubah, setBerubah] = useState(false)
  const [petugas, setPetugas] = useState<{ nama: string; jabatan: string | null }[]>([])

  const load = async () => {
    setLoading(true)
    try {
      const { data: d } = await api.get<Jawaban>('/laporan/ba-stok-opname', { params: { tahun } })
      setData(d)
      setIsian(d.isian)
      setBerubah(false)
    } catch { toast.error('Gagal memuat data BA Stok Opname') }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tahun]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini
  useEffect(() => {
    api.get('/laporan/petugas', { silent: true }).then(({ data }) => setPetugas(data || [])).catch(() => {})
  }, [])

  const ubah = <K extends keyof Isian>(k: K, v: Isian[K]) => {
    setIsian(s => (s ? { ...s, [k]: v } : s))
    setBerubah(true)
  }
  const ubahBaris = <K extends 'tim' | 'pimpinan' | 'target'>(k: K, i: number, patch: Partial<Isian[K][number]>) => {
    if (!isian) return
    const daftar = [...isian[k]] as Isian[K][number][]
    daftar[i] = { ...daftar[i], ...patch }
    ubah(k, daftar as Isian[K])
  }
  const tambahBaris = (k: 'tim' | 'pimpinan' | 'target') => {
    if (!isian) return
    const kosong = k === 'target' ? { uraian: '', luas: null, pohon: null, volume: null } : { nama: '', jabatan: k === 'tim' ? 'GANISPH PKB' : '' }
    ubah(k, [...isian[k], kosong] as never)
  }
  const hapusBaris = (k: 'tim' | 'pimpinan' | 'target', i: number) => {
    if (!isian) return
    ubah(k, isian[k].filter((_, j) => j !== i) as never)
  }

  const kirim = async () => {
    if (!isian) return
    setSimpan(true)
    try {
      await api.put('/laporan/ba-stok-opname', { tahun, isian })
      toast.success(`Isian BA Stok Opname ${tahun} disimpan`)
      await load()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan isian') }
    finally { setSimpan(false) }
  }

  const r = data?.ringkasan
  const vol = (j?: Jumlah) => (j ? `${fmtVol(j.vol)} m³` : '-')
  const pcs = (j?: Jumlah) => (j ? `${fmtInt(j.pcs)} batang` : '')
  const tunggakan = r ? (r.psdh.kewajiban_psdh - r.psdh.bayar_psdh) + (r.psdh.kewajiban_dr - r.psdh.bayar_dr) : 0

  return (
    <div className="space-y-3">
      <div className="bf p-3 flex flex-wrap items-end gap-3">
        <Field label="Tahun Stock Opname">
          <select className="input text-sm" style={{ width: 110 }} value={tahun}
            onChange={e => {
              if (berubah) toast('Isian yang belum disimpan ditinggalkan', { icon: '⚠️' })
              setTahun(Number(e.target.value))
            }}>
            {tahunOptions().map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
        <span className="text-xs" style={{ color: 'var(--c-text2)' }}>
          Per 31 Desember {tahun} · {data?.tersimpan ? 'isian tersimpan' : 'isian belum disimpan (bawaan / dibawa dari tahun lalu)'}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {bisaUbah && (
            <button className="btn btn-primary btn-sm" onClick={kirim} disabled={simpan || !isian}>
              <Save size={13} /> {simpan ? 'Menyimpan…' : 'Simpan isian'}
            </button>
          )}
          <TombolPratinjau judul="Pratinjau BA Stok Opname (isian tersimpan)" disabled={loading}
            target={() => url(tahun)} />
          <button className="btn btn-secondary btn-sm" disabled={loading}
            title="Ekspor BA Stok Opname (Excel: BA, VI, VII, Stock, PSDH-DR, daftar persediaan per TPK)"
            onClick={() => unduhBerkas(url(tahun))}>
            <FileSpreadsheet size={13} /> Ekspor
          </button>
          <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat ulang
          </button>
        </div>
      </div>
      {berubah && (
        <div className="text-xs px-1" style={{ color: 'var(--c-warn, var(--t-oranye-tx2))' }}>
          Ada perubahan isian yang belum disimpan — Pratinjau & Ekspor memakai isian tersimpan.
        </div>
      )}

      <KpiStrip memuat={loading && !r} items={r ? [
        { label: `Stok SO 31 Des ${tahun - 1}`, nilai: vol(r.so_awal), sub: pcs(r.so_awal) },
        { label: `LHP ${tahun}`, nilai: vol(r.lhp), sub: pcs(r.lhp) },
        { label: `Keluar SKSHHK ${tahun}`, nilai: vol(r.keluar), sub: pcs(r.keluar) },
        { label: `Stok 31 Des ${tahun}`, nilai: vol(r.stok_akhir), sub: pcs(r.stok_akhir), ikon: ClipboardCheck },
        { label: 'Belum di-LHP-kan', nilai: vol(r.belum_lhp), sub: pcs(r.belum_lhp) },
        { label: 'Tunggakan PSDH+DR', nilai: fmtRp(tunggakan),
          sub: r.psdh.lhp_tanpa_tarif.length ? `${r.psdh.lhp_tanpa_tarif.length} LHP belum bertarif` : 'semua LHP bertarif',
          warna: r.psdh.lhp_tanpa_tarif.length ? 'var(--c-warn)' : undefined },
      ] : []} />

      {loading && !data ? (
        <div className="flex justify-center py-12"><Spinner size={28} /></div>
      ) : r && isian && (
        <div className="grid gap-3 lg:grid-cols-2">
          {/* Ringkasan angka */}
          <div className="card overflow-hidden">
            <div className="px-3 py-2 text-xs font-bold uppercase" style={{ borderBottom: '1px solid var(--c-border)', color: 'var(--c-text2)' }}>
              Ringkasan stok (batang + non batang per batang)
            </div>
            <table className="tbl">
              <thead><tr><th>Uraian</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">Non batang (m³)</th></tr></thead>
              <tbody>
                {([
                  [`Stok SO per 31 Des ${tahun - 1}`, r.so_awal],
                  [`Penambahan LHP ${tahun}`, r.lhp],
                  [`Pengurangan SKSHHK ${tahun}`, r.keluar],
                  [`Pengurangan DKDS / kayu afkir ${tahun}`, r.afkir],
                  [`Selisih bucking ${tahun} (induk − potongan)`, r.bucking],
                  [`Stok per 31 Des ${tahun} — produksi s/d ${tahun - 1}`, r.stok_akhir_lama],
                  [`Stok per 31 Des ${tahun} — produksi ${tahun}`, r.stok_akhir_baru],
                  [`Stok per 31 Des ${tahun}`, r.stok_akhir],
                ] as [string, Jumlah][]).map(([l, j], i) => (
                  <tr key={i} style={i === 7 ? { fontWeight: 700 } : undefined}>
                    <td className="text-xs">{l}</td>
                    <td className="num font-mono text-xs">{fmtInt(j.pcs)}</td>
                    <td className="num font-mono text-xs">{fmtVol(j.vol_batang)}</td>
                    <td className="num font-mono text-xs">{fmtVol(j.vol_non_batang)}</td>
                  </tr>
                ))}
                {r.per_tpk.map(t => (
                  <tr key={t.kode_tpk}>
                    <td className="text-xs" style={{ paddingLeft: 18 }}>di {t.nama_tpk}</td>
                    <td className="num font-mono text-xs">{fmtInt(t.stok.pcs)}</td>
                    <td className="num font-mono text-xs">{fmtVol(t.stok.vol_batang)}</td>
                    <td className="num font-mono text-xs">{fmtVol(t.stok.vol_non_batang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-3 py-2 text-xs space-y-1" style={{ color: 'var(--c-text2)' }}>
              <div>PSDH: kewajiban {fmtRp(r.psdh.kewajiban_psdh)} · bayar {fmtRp(r.psdh.bayar_psdh)} — DR: kewajiban {fmtRp(r.psdh.kewajiban_dr)} · bayar {fmtRp(r.psdh.bayar_dr)}</div>
              {r.psdh.lhp_tanpa_tarif.length > 0 && (
                <div style={{ color: 'var(--c-warn)' }}>
                  {r.psdh.lhp_tanpa_tarif.length} No. LHP {tahun} belum diisi tarifnya (Laporan → PSDH/DR → Tarif & Bayar per LHP); belum ikut dihitung.
                </div>
              )}
              <div>Stok = stok aplikasi (batang + potongan aktif). Batang yang di-bucking keluar pada tanggal bucking dan potongannya masuk; selisihnya tercatat sebagai &quot;Selisih bucking&quot;.</div>
            </div>
          </div>

          {/* Isian manual */}
          <div className="card p-3 space-y-3">
            <div className="text-xs font-bold uppercase" style={{ color: 'var(--c-text2)' }}>Isian Berita Acara</div>
            <fieldset disabled={!bisaUbah} className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="Tanggal BA"><input type="date" className="input" value={isian.tanggal_ba} onChange={e => ubah('tanggal_ba', e.target.value)} /></Field>
                <Field label="Tempat dibuat"><input className="input" value={isian.tempat} onChange={e => ubah('tempat', e.target.value)} /></Field>
                <Field label="Nomor surat tugas"><input className="input" value={isian.nomor_surat_tugas} onChange={e => ubah('nomor_surat_tugas', e.target.value)} /></Field>
                <Field label="Tanggal surat tugas"><input type="date" className="input" value={isian.tanggal_surat_tugas} onChange={e => ubah('tanggal_surat_tugas', e.target.value)} /></Field>
                <Field label="Pemberi tugas"><input className="input" value={isian.pemberi_tugas} onChange={e => ubah('pemberi_tugas', e.target.value)} /></Field>
                <Field label="Wilayah lokasi"><input className="input" value={isian.wilayah} onChange={e => ubah('wilayah', e.target.value)} /></Field>
                <Field label="Nomor SK RKT PH"><input className="input" value={isian.sk_nomor} onChange={e => ubah('sk_nomor', e.target.value)} /></Field>
                <Field label="Tanggal SK RKT PH"><input type="date" className="input" value={isian.sk_tanggal} onChange={e => ubah('sk_tanggal', e.target.value)} /></Field>
                <Field label="Masa berlaku SK"><input type="date" className="input" value={isian.sk_masa_berlaku} onChange={e => ubah('sk_masa_berlaku', e.target.value)} /></Field>
                <Field label="Camp"><input className="input" value={isian.camp} onChange={e => ubah('camp', e.target.value)} /></Field>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="label mb-0">Target RKTPH {tahun}</label>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => tambahBaris('target')}><Plus size={13} /> Baris</button>
                </div>
                <table className="tbl">
                  <thead><tr><th>Target</th><th className="num">Luas (Ha)</th><th className="num">Pohon</th><th className="num">Volume (m³)</th><th /></tr></thead>
                  <tbody>
                    {isian.target.length === 0 && <tr><td colSpan={5} className="text-xs text-center" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>}
                    {isian.target.map((t, i) => (
                      <tr key={i}>
                        <td><input className="input text-xs" value={t.uraian} placeholder="Sistem Silvikultur THPB Unit I Tahun …" onChange={e => ubahBaris('target', i, { uraian: e.target.value })} /></td>
                        <td><input className="input text-xs num" style={{ width: 90 }} inputMode="decimal" value={t.luas ?? ''} onChange={e => ubahBaris('target', i, { luas: e.target.value })} /></td>
                        <td><input className="input text-xs num" style={{ width: 70 }} inputMode="numeric" value={t.pohon ?? ''} onChange={e => ubahBaris('target', i, { pohon: e.target.value })} /></td>
                        <td><input className="input text-xs num" style={{ width: 100 }} inputMode="decimal" value={t.volume ?? ''} onChange={e => ubahBaris('target', i, { volume: e.target.value })} /></td>
                        <td><button type="button" className="btn btn-secondary btn-sm" title="Hapus baris" onClick={() => hapusBaris('target', i)}><Trash2 size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <datalist id="ba-so-petugas">
                {petugas.map((p, i) => <option key={i} value={p.nama}>{p.jabatan || ''}</option>)}
              </datalist>
              {([['tim', 'Tim pemeriksa (penanda tangan kanan)'], ['pimpinan', 'Pimpinan perusahaan (penanda tangan kiri)']] as const).map(([k, judul]) => (
                <div key={k}>
                  <div className="flex items-center justify-between mb-1">
                    <label className="label mb-0">{judul}</label>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => tambahBaris(k)}><Plus size={13} /> Orang</button>
                  </div>
                  <div className="space-y-1">
                    {isian[k].map((o, i) => (
                      <div key={i} className="flex gap-2 items-center">
                        <span className="text-xs w-5 text-right" style={{ color: 'var(--c-text2)' }}>{i + 1}.</span>
                        <input className="input text-xs" list="ba-so-petugas" placeholder="Nama" value={o.nama}
                          onChange={e => {
                            const p = petugas.find(x => x.nama === e.target.value)
                            ubahBaris(k, i, p && !o.jabatan ? { nama: e.target.value, jabatan: p.jabatan || '' } : { nama: e.target.value })
                          }} />
                        <input className="input text-xs" placeholder="Jabatan" value={o.jabatan} onChange={e => ubahBaris(k, i, { jabatan: e.target.value })} />
                        <button type="button" className="btn btn-secondary btn-sm" title="Hapus" onClick={() => hapusBaris(k, i)}><Trash2 size={13} /></button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <Field label="Kesimpulan (IX.3)">
                <textarea className="input text-xs" rows={2} value={isian.kesimpulan} onChange={e => ubah('kesimpulan', e.target.value)} />
              </Field>
            </fieldset>
          </div>
        </div>
      )}
    </div>
  )
}

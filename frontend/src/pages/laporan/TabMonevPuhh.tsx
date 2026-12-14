/**
 * Laporan Monitoring dan Evaluasi Penatausahaan Hasil Hutan (formulir ITCI.FRM.PUH.01.11.00).
 *
 * Rencana tebang (LHC) & realisasi pengukuran per blok × petak dihitung backend untuk blok RKT tahun
 * terpilih; layar ini mengisi Kendala, Saran, dan penanda tangan (disimpan per tahun). Petak tanpa
 * realisasi pengukuran bisa tidak diikutkan (centang, disimpan bersama isian per tahun); persentase, Pratinjau &
 * Ekspor ikut pilihan di layar (`kecuali`).
 */
import { useEffect, useState } from 'react'
import { FileSpreadsheet, RefreshCw, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import { fmtInt, fmtNum, fmtVol } from '../../utils/fmt'
import { tahunOptions } from '../../utils/tahun'
import { unduhBerkas } from '../../utils/preview'
import { useAuth } from '../../hooks/useAuth'
import KpiStrip from '../../components/KpiStrip'
import TombolPratinjau from '../../components/TombolPratinjau'
import Spinner, { Field } from '../../components/Spinner'

interface Petak { petak: string; n: number; vol: number; btg: number; vol_ukur: number }
interface Blok { kode_blok: string; label: string; petak: Petak[] }
interface Isian { kendala: string[]; saran: string[]; ttd_gm: number | null; ttd_kasie: number | null; ttd_ganisph: number | null; kecuali?: string[] }
interface Petugas { id: number; nama: string; jabatan: string | null; jenis: string | null; no_reg: string | null }
interface Jawaban { tahun: number; blok: Blok[]; isian: Isian; tersimpan: boolean; petugas: Petugas[] }
type Ttd = Pick<Isian, 'ttd_gm' | 'ttd_kasie' | 'ttd_ganisph'>

const url = (tahun: number, kecuali: Set<string>) =>
  `/api/laporan/monev-puhh/download?tahun=${tahun}&kecuali=${encodeURIComponent([...kecuali].join(','))}`
const kunci = (b: Blok, p: Petak) => `${b.kode_blok}|${p.petak}`
// persen 2 desimal, sama dengan Excel (ROUND(a/b*100,2))
const pct = (a: number, b: number) => (b ? fmtNum((a / b) * 100, 2) : '')
const jumlah = (ps: Petak[]) => ps.reduce((a, p) => ({ ...a, n: a.n + p.n, vol: a.vol + p.vol, btg: a.btg + p.btg, vol_ukur: a.vol_ukur + p.vol_ukur }),
  { petak: '', n: 0, vol: 0, btg: 0, vol_ukur: 0 })
const butir = (t: string) => t.split('\n').map(x => x.trim()).filter(Boolean)

function Angka({ p }: { p: Petak }) {
  const ada = p.btg > 0
  return (
    <>
      <td className="num text-xs">{fmtInt(p.n)}</td>
      <td className="num text-xs">{fmtVol(p.vol)}</td>
      <td className="num text-xs">{ada ? fmtInt(p.btg) : ''}</td>
      <td className="num text-xs">{ada ? fmtVol(p.vol_ukur) : ''}</td>
      <td className="num text-xs">{ada ? pct(p.btg, p.n) : ''}</td>
      <td className="num text-xs">{ada ? pct(p.vol_ukur, p.vol) : ''}</td>
    </>
  )
}

export function TabMonevPuhh() {
  const { hasRole } = useAuth()
  const bisaUbah = hasRole('operator')
  const [tahun, setTahun] = useState(new Date().getFullYear())
  const [data, setData] = useState<Jawaban | null>(null)
  // Kendala & saran diedit sebagai teks, satu butir per baris.
  const [kendala, setKendala] = useState('')
  const [saran, setSaran] = useState('')
  const [ttd, setTtd] = useState<Ttd>({ ttd_gm: null, ttd_kasie: null, ttd_ganisph: null })
  const [loading, setLoading] = useState(false)
  const [simpan, setSimpan] = useState(false)
  const [berubah, setBerubah] = useState(false)
  // petak tanpa realisasi yang TIDAK diikutkan (kunci `kode_blok|petak`)
  const [kecuali, setKecuali] = useState<Set<string>>(new Set())

  const load = async () => {
    setLoading(true)
    try {
      const { data: d } = await api.get<Jawaban>('/laporan/monev-puhh', { params: { tahun } })
      setData(d)
      setKecuali(new Set(d.isian.kecuali ?? []))
      setKendala(d.isian.kendala.join('\n'))
      setSaran(d.isian.saran.join('\n'))
      setTtd({ ttd_gm: d.isian.ttd_gm, ttd_kasie: d.isian.ttd_kasie, ttd_ganisph: d.isian.ttd_ganisph })
      setBerubah(false)
    } catch { toast.error('Gagal memuat data Monev PUHH') }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tahun]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const kirim = async () => {
    setSimpan(true)
    try {
      await api.put('/laporan/monev-puhh', { tahun, isian: { kendala: butir(kendala), saran: butir(saran), ...ttd, kecuali: [...kecuali] } })
      toast.success(`Isian Monev PUHH ${tahun} disimpan`)
      await load()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan isian') }
    finally { setSimpan(false) }
  }

  const ikut = (b: Blok, p: Petak) => p.btg > 0 || !kecuali.has(kunci(b, p))
  const blokIkut = (data?.blok ?? []).map(b => ({ ...b, petak: b.petak.filter(p => ikut(b, p)) })).filter(b => b.petak.length > 0)
  const semua = blokIkut.flatMap(b => b.petak)
  const tot = jumlah(semua)
  const tanpaUkur = (data?.blok ?? []).flatMap(b => b.petak.filter(p => p.btg <= 0).map(p => kunci(b, p)))
  const ubahIkut = (k: string, ya: boolean) => { setKecuali(s => { const n = new Set(s); if (ya) n.delete(k); else n.add(k); return n }); setBerubah(true) }
  const pilihTtd = (k: keyof Ttd, label: string, jenis: string) => (
    <Field label={label}>
      <select className="input text-sm" value={ttd[k] ?? ''}
        onChange={e => { setTtd(s => ({ ...s, [k]: e.target.value ? Number(e.target.value) : null })); setBerubah(true) }}>
        <option value="">— Pilih petugas —</option>
        {(data?.petugas ?? []).filter(p => p.jenis === jenis).map(p => (
          <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
        ))}
      </select>
    </Field>
  )
  let no = 0

  return (
    <div className="space-y-3">
      <div className="bf p-3 flex flex-wrap items-end gap-3">
        <Field label="Tahun RKT">
          <select className="input text-sm" style={{ width: 110 }} value={tahun}
            onChange={e => {
              if (berubah) toast('Isian yang belum disimpan ditinggalkan', { icon: '⚠️' })
              setTahun(Number(e.target.value))
            }}>
            {tahunOptions().map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
        <span className="text-xs" style={{ color: 'var(--c-text2)' }}>
          Blok RKT tahun {tahun} · {data?.tersimpan ? 'isian tersimpan' : 'isian belum disimpan'}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {bisaUbah && (
            <button className="btn btn-primary btn-sm" onClick={kirim} disabled={simpan || !data}>
              <Save size={13} /> {simpan ? 'Menyimpan…' : 'Simpan isian'}
            </button>
          )}
          <TombolPratinjau judul="Pratinjau Laporan Monev PUHH (isian tersimpan)" disabled={loading} target={() => url(tahun, kecuali)} />
          <button className="btn btn-secondary btn-sm" disabled={loading} title="Ekspor Laporan Monev PUHH (Excel)"
            onClick={() => unduhBerkas(url(tahun, kecuali))}>
            <FileSpreadsheet size={13} /> Ekspor
          </button>
          <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat ulang
          </button>
        </div>
      </div>
      {tanpaUkur.length > 0 && (
        <label className="flex items-center gap-2 text-xs px-1" style={{ minHeight: 24 }}>
          <input type="checkbox" checked={kecuali.size === 0}
            ref={el => { if (el) el.indeterminate = kecuali.size > 0 && kecuali.size < tanpaUkur.length }}
            onChange={e => { setKecuali(e.target.checked ? new Set() : new Set(tanpaUkur)); setBerubah(true) }} />
          Ikutkan petak tanpa realisasi pengukuran ({fmtInt(tanpaUkur.length - kecuali.size)} dari {fmtInt(tanpaUkur.length)} petak) —
          petak yang tidak dicentang dikeluarkan dari tabel, persentase, Pratinjau & Ekspor
        </label>
      )}
      {berubah && (
        <div className="text-xs px-1" style={{ color: 'var(--c-warn)' }}>
          Ada perubahan yang belum disimpan — Kendala, Saran & penanda tangan di Pratinjau/Ekspor memakai isian tersimpan; pilihan petak memakai yang tampil di layar.
        </div>
      )}

      <KpiStrip memuat={loading && !data} items={data ? [
        { label: 'Rencana tebang', nilai: `${fmtVol(tot.vol)} m³`, sub: `${fmtInt(tot.n)} pohon` },
        { label: 'Realisasi pengukuran', nilai: `${fmtVol(tot.vol_ukur)} m³`, sub: `${fmtInt(tot.btg)} batang` },
        { label: 'Persentase volume', nilai: pct(tot.vol_ukur, tot.vol) || '-', sub: `batang ${pct(tot.btg, tot.n) || '-'}` },
        { label: 'Petak', nilai: fmtInt(semua.length), sub: `${fmtInt(semua.filter(p => p.btg > 0).length)} sudah diukur${kecuali.size ? ` · ${fmtInt(kecuali.size)} tidak diikutkan` : ''}` },
      ] : []} />

      {loading && !data ? (
        <div className="flex justify-center py-12"><Spinner size={28} /></div>
      ) : data && (
        <div className="grid gap-3 lg:grid-cols-[3fr_2fr]">
          <div className="card overflow-auto" style={{ maxHeight: '70vh' }}>
            <table className="tbl font-laporan">
              <thead>
                <tr><th rowSpan={2}><span className="sr-only">Ikutkan</span></th><th rowSpan={2}>No</th><th rowSpan={2}>Blok RKT</th><th rowSpan={2}>Petak</th>
                  <th colSpan={2}>Rencana Tebang</th><th colSpan={2}>Pengukuran</th><th colSpan={2}>Persentase (%)</th></tr>
                <tr><th className="num">n</th><th className="num">Volume (m³)</th><th className="num">batang</th><th className="num">Volume (m³)</th>
                  <th className="num">batang</th><th className="num">Volume (m³)</th></tr>
              </thead>
              <tbody>
                {data.blok.length === 0 && <tr><td colSpan={10} className="text-center text-xs" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>}
                {data.blok.flatMap(b => b.petak.map((p, i) => {
                  const ya = ikut(b, p)
                  return (
                    <tr key={kunci(b, p)} style={ya ? undefined : { color: 'var(--c-text3)', textDecoration: 'line-through' }}>
                      <td>{p.btg <= 0 && (
                        <input type="checkbox" checked={ya} aria-label={`Ikutkan petak ${p.petak}`} onChange={e => ubahIkut(kunci(b, p), e.target.checked)} />
                      )}</td>
                      <td className="num">{ya ? ++no : ''}</td>
                      {i === 0 && <td rowSpan={b.petak.length} className="text-xs" style={{ verticalAlign: 'top' }}>{b.label}</td>}
                      <td className="text-xs">{p.petak}</td>
                      <Angka p={p} />
                    </tr>
                  )
                }))}
              </tbody>
              {blokIkut.length > 0 && (
                <tfoot>
                  {[...blokIkut.map(b => ({ label: `Jumlah ${b.label}`, j: jumlah(b.petak) })), { label: 'Total', j: tot }].map(x => (
                    <tr key={x.label} style={{ fontWeight: 700 }}>
                      <td colSpan={4} className="text-xs">{x.label}</td>
                      <Angka p={x.j} />
                    </tr>
                  ))}
                </tfoot>
              )}
            </table>
          </div>

          <div className="card p-3 space-y-3">
            <div className="text-xs font-bold uppercase" style={{ color: 'var(--c-text2)' }}>Isian laporan</div>
            <fieldset disabled={!bisaUbah} className="space-y-3">
              <Field label="III. Kendala (satu butir per baris)">
                <textarea className="input text-xs" rows={5} value={kendala} onChange={e => { setKendala(e.target.value); setBerubah(true) }} />
              </Field>
              <Field label="IV. Saran (satu butir per baris)">
                <textarea className="input text-xs" rows={5} value={saran} onChange={e => { setSaran(e.target.value); setBerubah(true) }} />
              </Field>
              {pilihTtd('ttd_gm', 'Diketahui oleh — GM Operasi', 'pimpinan')}
              {pilihTtd('ttd_kasie', 'Diperiksa oleh — Kasie PUHH & PHH', 'pimpinan')}
              {pilihTtd('ttd_ganisph', 'Dibuat oleh — GANISPH-PKB', 'ganisph')}
            </fieldset>
            <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
              Rencana tebang = pohon LHC per petak. Pengukuran = batang ukur yang barcodenya cocok dengan pohon LHC petak itu (seluruh waktu).
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

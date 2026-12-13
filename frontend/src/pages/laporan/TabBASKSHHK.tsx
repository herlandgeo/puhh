/**
 * BA SKSHHK — tiga formulir per No. SKSHHK (dibangun backend dari batang penjualan):
 *   ITCI.FRM.PUH.01.07.00  Berita Acara Penerbitan SKSHHK (.docx)
 *   ITCI.FRM.PUH.01.08.00  Berita Acara Pemeriksaan Kayu Bulat (.docx)
 *   ITCI.FRM.PUH.01.08.00  Lampiran Pemeriksaan Fisik Kayu (.xlsx)
 * Fisik disamakan dengan data dokumen (selisih nol). Isian per SKSHHK disimpan di server;
 * GANISPH dan Petugas dipilih dari master Petugas.
 */
import { useEffect, useMemo, useState } from 'react'
import { FileSpreadsheet, FileText, RefreshCw, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import { fmtInt, fmtVol } from '../../utils/fmt'
import { unduhBerkas } from '../../utils/preview'
import { useAuth } from '../../hooks/useAuth'
import Spinner, { Field } from '../../components/Spinner'

interface Ringkas {
  no_skshhk: string; tanggal: string | null; pembeli: string | null; no_dkb: string | null
  batang: number; volume: number; sudah_isi: boolean
}
interface Petugas { id: number; nama: string; jabatan: string | null; jenis: string; no_reg: string | null }
interface Isian {
  sk_nomor: string | null; sk_tanggal: string | null; tpk: string | null; tgl_pemeriksaan: string | null
  tgl_diterima: string | null; sesuai: boolean | null; ganisph_id: number | null; petugas_id: number | null
}
interface Detail {
  no_skshhk: string; tanggal_skshhk: string; no_dkb: string; pembeli: string
  isian: Isian | null
  kelompok: { kelompok: string; batang: number; volume: number }[]
  total: { batang: number; volume: number }
}

const url = (no: string, dok: 'penerbitan' | 'pemeriksaan' | 'lampiran') =>
  `/api/laporan/ba-skshhk/${encodeURIComponent(no)}/download?dok=${dok}`

const KOSONG: Isian = {
  sk_nomor: '', sk_tanggal: '', tpk: '', tgl_pemeriksaan: '', tgl_diterima: '', sesuai: true, ganisph_id: null, petugas_id: null,
}

export function TabBASKSHHK() {
  const { hasRole } = useAuth()
  const bisaUbah = hasRole('operator')
  const [daftar, setDaftar] = useState<Ringkas[]>([])
  const [petugas, setPetugas] = useState<Petugas[]>([])
  const [pilih, setPilih] = useState<string>('')
  const [detail, setDetail] = useState<Detail | null>(null)
  const [isian, setIsian] = useState<Isian>(KOSONG)
  const [loading, setLoading] = useState(false)
  const [simpan, setSimpan] = useState(false)

  const muatDaftar = async () => {
    setLoading(true)
    try {
      const [{ data: d }, { data: p }] = await Promise.all([
        api.get<Ringkas[]>('/laporan/ba-skshhk/daftar'),
        api.get<Petugas[]>('/laporan/ba-skshhk/petugas', { silent: true }),
      ])
      setDaftar(d)
      setPetugas(p)
      if (!pilih && d.length) setPilih(d[0].no_skshhk)
    } catch (e) { tampilGalat(e, 'Gagal memuat daftar SKSHHK') }
    finally { setLoading(false) }
  }

  const muatDetail = async (no: string) => {
    if (!no) return
    try {
      const { data: d } = await api.get<Detail>(`/laporan/ba-skshhk/${encodeURIComponent(no)}`)
      setDetail(d)
      setIsian({ ...KOSONG, ...(d.isian || {}), sesuai: d.isian?.sesuai ?? true,
        ganisph_id: d.isian?.ganisph_id ?? null, petugas_id: d.isian?.petugas_id ?? null,
        sk_nomor: d.isian?.sk_nomor ?? '', tpk: d.isian?.tpk ?? '',
        sk_tanggal: d.isian?.sk_tanggal ?? '', tgl_pemeriksaan: d.isian?.tgl_pemeriksaan ?? '', tgl_diterima: d.isian?.tgl_diterima ?? '' })
    } catch (e) { tampilGalat(e, 'Gagal memuat SKSHHK') }
  }

  useEffect(() => { muatDaftar() }, []) // eslint-disable-line react-hooks/exhaustive-deps -- muat sekali saat dibuka
  useEffect(() => { muatDetail(pilih) }, [pilih])

  const ganisph = useMemo(() => petugas.filter(p => p.jenis === 'ganisph'), [petugas])
  const pemeriksa = useMemo(() => petugas.filter(p => p.jenis !== 'ganisph'), [petugas])

  const kirim = async () => {
    if (!pilih) return
    setSimpan(true)
    try {
      await api.put(`/laporan/ba-skshhk/${encodeURIComponent(pilih)}`, isian)
      toast.success(`Isian BA SKSHHK ${pilih} disimpan`)
      await muatDaftar()
      await muatDetail(pilih)
    } catch (e) { tampilGalat(e, 'Gagal menyimpan isian') }
    finally { setSimpan(false) }
  }

  const ubah = <K extends keyof Isian>(k: K, v: Isian[K]) => setIsian(s => ({ ...s, [k]: v }))

  return (
    <div className="space-y-3">
      <div className="bf p-3 flex flex-wrap items-end gap-3">
        <Field label="No. SKSHHK">
          <select className="input text-sm" style={{ width: 280 }} value={pilih} onChange={e => setPilih(e.target.value)}>
            {daftar.length === 0 && <option value="">— Belum ada SKSHHK —</option>}
            {daftar.map(r => (
              <option key={r.no_skshhk} value={r.no_skshhk}>
                {r.no_skshhk} · {r.tanggal ? r.tanggal.slice(0, 10) : '-'}{r.sudah_isi ? '' : ' (belum diisi)'}
              </option>
            ))}
          </select>
        </Field>
        {detail && (
          <span className="text-xs" style={{ color: 'var(--c-text2)' }}>
            {detail.pembeli} · {fmtInt(detail.total.batang)} batang · {fmtVol(detail.total.volume)} m³
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <button className="btn btn-secondary btn-sm" disabled={!pilih} onClick={() => unduhBerkas(url(pilih, 'penerbitan'))}>
            <FileText size={13} /> BA Penerbitan (.docx)
          </button>
          <button className="btn btn-secondary btn-sm" disabled={!pilih} onClick={() => unduhBerkas(url(pilih, 'pemeriksaan'))}>
            <FileText size={13} /> BA Pemeriksaan (.docx)
          </button>
          <button className="btn btn-secondary btn-sm" disabled={!pilih} onClick={() => unduhBerkas(url(pilih, 'lampiran'))}>
            <FileSpreadsheet size={13} /> Lampiran (.xlsx)
          </button>
          <button className="btn btn-secondary btn-sm" onClick={muatDaftar} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat ulang
          </button>
        </div>
      </div>

      {!detail ? <Spinner /> : (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="card p-3 space-y-2">
            <div className="font-semibold text-sm">Isian formulir</div>
            <Field label="No. SK Direksi">
              <input className="input text-sm" value={isian.sk_nomor ?? ''} disabled={!bisaUbah}
                onChange={e => ubah('sk_nomor', e.target.value)} />
            </Field>
            <Field label="Tanggal SK Direksi">
              <input type="date" className="input text-sm" value={isian.sk_tanggal ?? ''} disabled={!bisaUbah}
                onChange={e => ubah('sk_tanggal', e.target.value)} />
            </Field>
            <Field label="Lokasi TPK">
              <input className="input text-sm" value={isian.tpk ?? ''} disabled={!bisaUbah}
                onChange={e => ubah('tpk', e.target.value)} />
            </Field>
            <Field label="Tanggal pemeriksaan">
              <input type="date" className="input text-sm" value={isian.tgl_pemeriksaan ?? ''} disabled={!bisaUbah}
                onChange={e => ubah('tgl_pemeriksaan', e.target.value)} />
            </Field>
            <Field label="Tanggal diterima (dokumen)">
              <input type="date" className="input text-sm" value={isian.tgl_diterima ?? ''} disabled={!bisaUbah}
                onChange={e => ubah('tgl_diterima', e.target.value)} />
            </Field>
            <Field label="Hasil pemeriksaan">
              <select className="input text-sm" value={isian.sesuai ? 'sesuai' : 'tidak'} disabled={!bisaUbah}
                onChange={e => ubah('sesuai', e.target.value === 'sesuai')}>
                <option value="sesuai">Sesuai dengan fisik kayu</option>
                <option value="tidak">Tidak sesuai dengan fisik kayu</option>
              </select>
            </Field>
          </div>

          <div className="card p-3 space-y-2">
            <div className="font-semibold text-sm">Penanda tangan (dari master Petugas)</div>
            <Field label="GANISPH PKB – P2SKSHHKB">
              <select className="input text-sm" value={isian.ganisph_id ?? ''} disabled={!bisaUbah}
                onChange={e => ubah('ganisph_id', e.target.value ? Number(e.target.value) : null)}>
                <option value="">— Pilih GANISPH —</option>
                {ganisph.map(p => <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` (${p.no_reg})` : ''}</option>)}
              </select>
            </Field>
            <Field label="Petugas pemeriksa">
              <select className="input text-sm" value={isian.petugas_id ?? ''} disabled={!bisaUbah}
                onChange={e => ubah('petugas_id', e.target.value ? Number(e.target.value) : null)}>
                <option value="">— Pilih petugas —</option>
                {pemeriksa.map(p => <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` (${p.no_reg})` : ''}</option>)}
              </select>
            </Field>
            {bisaUbah && (
              <div className="pt-2">
                <button className="btn btn-primary btn-sm" onClick={kirim} disabled={simpan || !pilih}>
                  <Save size={13} /> {simpan ? 'Menyimpan…' : 'Simpan isian SKSHHK ini'}
                </button>
              </div>
            )}
          </div>

          <div className="card p-3 md:col-span-2">
            <div className="font-semibold text-sm mb-2">Rekap per kelompok jenis (fisik = dokumen, selisih nol)</div>
            <table className="tbl">
              <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Volume (m³)</th></tr></thead>
              <tbody>
                {detail.kelompok.map(k => (
                  <tr key={k.kelompok}><td>{k.kelompok}</td><td className="num">{fmtInt(k.batang)}</td><td className="num">{fmtVol(k.volume)}</td></tr>
                ))}
                <tr className="font-semibold"><td>TOTAL</td><td className="num">{fmtInt(detail.total.batang)}</td><td className="num">{fmtVol(detail.total.volume)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

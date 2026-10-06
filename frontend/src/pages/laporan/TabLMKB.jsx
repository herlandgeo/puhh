/**
 * LMKB - Laporan Mutasi Kayu Bulat per TPK (wajib pemerintah).
 */
import { useState, useEffect } from 'react'
import { Download, FileText, RefreshCw, Printer } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtInt, fmtRp, fmtTgl, fmtAngka, fmtVol4 } from '../../utils/fmt'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { tahunOptions } from '../../utils/tahun'
import { bukaPratinjau } from '../../utils/preview'

export function TabLMKB() {
  const now   = new Date()
  const [tahun,      setTahun]      = useState(now.getFullYear())
  const [bulan,      setBulan]      = useState(now.getMonth() + 1)
  const [data,       setData]       = useState(null)
  const [loading,    setLoading]    = useState(false)
  const [tpk,        setTpk]        = useState('')
  const [petugas,    setPetugas]    = useState([])
  const [ttdGanisph, setTtdGanisph] = useState('')
  const [ttdKasie,   setTtdKasie]   = useState('')
  const [ttdManager, setTtdManager] = useState('')
  const [ganisph,    setGanisph]    = useState([])

  const BULAN_NM = ['','Januari','Februari','Maret','April','Mei','Juni',
                    'Juli','Agustus','September','Oktober','November','Desember']

  useEffect(() => {
    // GANISPH tanda tangan kiri, pimpinan (Kasie) tanda tangan kanan
    api.get('/laporan/petugas', { params: { jenis: 'pimpinan' } })
      .then(r => setPetugas(r.data || []))
      .catch(() => {})
    api.get('/laporan/petugas', { params: { jenis: 'ganisph' } })
      .then(r => setGanisph(r.data || []))
      .catch(() => {})
  }, [])

  const load = async () => {
    setLoading(true)
    try {
      const params = { tahun, bulan }
      if (tpk) params.tpk = tpk
      const { data } = await api.get('/laporan/lmkb', { params })
      setData(data)
    } catch { toast.error('Gagal memuat LMKB') }
    finally  { setLoading(false) }
  }

  const [dlLoading, setDlLoading] = useState('')

  const dl = async (url) => {
    if (dlLoading) return
    setDlLoading(url)
    try {
      const path = url.startsWith('/api') ? url.slice(4) : url
      const resp = await api.get(path, { responseType: 'blob' })
      const cd   = resp.headers?.['content-disposition'] || ''
      const m    = cd.match(/filename[^;=\n]*=["']?([^"'\n]+)/)
      const fname = m ? m[1].trim() : 'laporan_sipuhh'
      const blobUrl = URL.createObjectURL(resp.data)
      const a = document.createElement('a')
      a.href = blobUrl; a.download = fname; a.click()
      URL.revokeObjectURL(blobUrl)
      toast.success(`Berhasil diunduh: ${fname}`)
    } catch { /* toast ditampilkan oleh api.js */ }
    finally { setDlLoading('') }
  }

  const ttdQ = `${ttdGanisph ? `&ttd_ganisph_id=${ttdGanisph}` : ''}${ttdKasie ? `&ttd_kasie_id=${ttdKasie}` : ''}`
  // Surat Pengantar: Manager/GM Operasi (Mengetahui) + Kasie (Dibuat Oleh)
  const suratQ = `${ttdManager ? `&ttd_manager_id=${ttdManager}` : ''}${ttdKasie ? `&ttd_kasie_id=${ttdKasie}` : ''}`
  const p    = `tahun=${tahun}&bulan=${bulan}${ttdQ}`

  const DOKUMEN = [
    {
      label: 'Laporan Mutasi Kayu Bulat TPK Hutan KM 41',
      sub:   'ITCI.FRM.PUH.01.03.00 · Excel',
      url:   () => `/api/laporan/lmkb/download?${p}&tpk=TPK-HTN-KM41`,
      color: 'btn-primary',
    },
    {
      label: 'Laporan Mutasi Kayu Bulat TPK Hutan KM 88',
      sub:   'ITCI.FRM.PUH.01.03.00 · Excel',
      url:   () => `/api/laporan/lmkb/download?${p}&tpk=TPK-HTN-KM88`,
      color: 'btn-primary',
    },
    {
      label: 'Laporan Mutasi Kayu Bulat TPK Antara KM 0',
      sub:   'ITCI.FRM.PUH.01.05.00 · Excel',
      url:   () => `/api/laporan/lmkb/download?${p}&tpk=TPK-ANT-KM0`,
      color: 'btn-primary',
    },
    {
      label: 'Daftar dan Rekapitulasi Mutasi Kayu Bulat',
      sub:   'ITCI.FRM.PUH.01.14.00 · Excel',
      url:   () => `/api/laporan/lmkb/rekap-download?${p}`,
      color: 'btn-secondary',
    },
    {
      label: `Surat Pengantar LMKB - ${BULAN_NM[bulan]} ${tahun}`,
      sub:   'TQ · Word (.docx)',
      url:   () => `/api/laporan/lmkb/surat-download?tahun=${tahun}&bulan=${bulan}${suratQ}`,
      color: 'btn-secondary',
    },
  ]

  return (
    <div className="space-y-4">
      {/* Filter + Download */}
      <div className="card p-3 space-y-3">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="label">Tahun</label>
            <select className="input w-24" value={tahun} onChange={e=>setTahun(+e.target.value)}>
              {tahunOptions().map(y=><option key={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Bulan</label>
            <select className="input w-36" value={bulan} onChange={e=>setBulan(+e.target.value)}>
              {BULAN_NM.slice(1).map((n,i)=><option key={i+1} value={i+1}>{n}</option>)}
            </select>
          </div>
          <div>
            <label className="label">TPK (preview)</label>
            <select className="input w-40" value={tpk} onChange={e=>setTpk(e.target.value)}>
              <option value="">Semua TPK</option>
              <option value="TPK-HTN-KM41">TPK Hutan KM 41</option>
              <option value="TPK-HTN-KM88">TPK Hutan KM 88</option>
              <option value="TPK-ANT-KM0">TPK Antara KM 0</option>
            </select>
          </div>
          <button className="btn btn-primary btn-sm" onClick={load} disabled={loading}>
            {loading?<><Spinner size={14}/> Hitung…</>:<><RefreshCw size={13}/> Hitung LMKB</>}
          </button>
        </div>

        {/* TTD Selector */}
        {(petugas.length > 0 || ganisph.length > 0) && (
          <div className="border-t border-[var(--c-border)] pt-3">
            <p className="label mb-2 text-[10px] uppercase tracking-wide">
              Tanda Tangan (opsional)
            </p>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="label text-[10px]">GANISPH PKB (kiri)</label>
                <select className="input text-xs" value={ttdGanisph} onChange={e=>setTtdGanisph(e.target.value)}>
                  <option value="">- Pilih -</option>
                  {(ganisph.length ? ganisph : petugas).map(p=><option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` - No. Reg. ${p.no_reg}` : ''}</option>)}
                </select>
              </div>
              <div>
                <label className="label text-[10px]">Kasie. PUHH &amp; PHH (kanan)</label>
                <select className="input text-xs" value={ttdKasie} onChange={e=>setTtdKasie(e.target.value)}>
                  <option value="">- Pilih -</option>
                  {petugas.map(p=><option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` (${p.jabatan})` : ''}</option>)}
                </select>
              </div>
              <div>
                <label className="label text-[10px]">Manager / GM Operasi</label>
                <select className="input text-xs" value={ttdManager} onChange={e=>setTtdManager(e.target.value)}>
                  <option value="">- Pilih -</option>
                  {petugas.map(p=><option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` (${p.jabatan})` : ''}</option>)}
                </select>
                <p className="text-[9px] mt-0.5" style={{color:'var(--c-text3)'}}>Hanya dipakai Surat Pengantar</p>
              </div>
            </div>
          </div>
        )}

        {/* Download panel */}
        <div className="border-t border-[var(--c-border)] pt-3">
          <p className="label mb-2 flex items-center gap-1"><Download size={12}/> Download Dokumen LMKB - {BULAN_NM[bulan]} {tahun}</p>
          <div className="flex flex-col gap-1.5">
            {/* satu tombol per dokumen: buka pratinjau; tombol unduh ada di dalamnya */}
            {DOKUMEN.map((d,i) => (
              <button key={i} onClick={() => bukaPratinjau(d.url())}
                className={`btn ${d.color} btn-sm justify-start text-left gap-2 w-full`}>
                <Printer size={12} className="flex-shrink-0"/>
                <span className="flex flex-col leading-tight">
                  <span className="font-medium">{d.label}</span>
                  <span className="text-[10px] opacity-70 font-normal">{d.sub}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {data && (
        <div className="space-y-3">
          {/* Summary header */}
          <div className="card p-4 border-amber-500/30">
            <div className="font-display font-bold text-lg text-amber-400 mb-1">
              LMKB - {BULAN_NM[data.header.bulan]} {data.header.tahun}
            </div>
            <div className="text-xs text-[var(--c-text2)]">{data.header.periode} · {data.header.kode_tpk}</div>
          </div>

          {/* Table */}
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="tbl text-xs">
                <thead>
                  <tr>
                    <th rowSpan={2} className="ctr w-6">#</th>
                    <th rowSpan={2}>Kelompok / Kelas Diameter</th>
                    <th colSpan={2} className="ctr bg-forest-800/60">Saldo Awal</th>
                    <th colSpan={2} className="ctr bg-green-900/30 text-green-400">Masuk</th>
                    <th colSpan={2} className="ctr bg-amber-900/30 text-amber-400">Keluar</th>
                    <th colSpan={2} className="ctr bg-forest-800/60">Saldo Akhir</th>
                  </tr>
                  <tr>
                    <th className="num bg-forest-800/40">Batang</th>
                    <th className="num bg-forest-800/40">m³</th>
                    <th className="num bg-green-900/20 text-green-400">Batang</th>
                    <th className="num bg-green-900/20 text-green-400">m³</th>
                    <th className="num bg-amber-900/20 text-amber-400">Batang</th>
                    <th className="num bg-amber-900/20 text-amber-400">m³</th>
                    <th className="num bg-forest-800/40">Batang</th>
                    <th className="num bg-forest-800/40">m³</th>
                  </tr>
                </thead>
                <tbody>
                  {data.detail.map((grp, gi) => {
                    const badgeCls = grp.kelompok_jenis==='Meranti'
                      ? 'badge-green' : grp.kelompok_jenis==='RC'
                      ? 'badge-amber' : 'badge-gray'
                    const rowNo = data.detail.slice(0,gi).reduce((s,g)=>s+g.baris.length,0)
                    return [
                      /* sub-header kelompok */
                      <tr key={`hdr-${gi}`} className="bg-forest-800/70">
                        <td colSpan={10} className="py-1 px-3 font-semibold text-[11px] uppercase tracking-widest">
                          <span className={`badge ${badgeCls} mr-2`}>{grp.kelompok_jenis}</span>
                          {grp.kelompok_jenis === 'Meranti' && 'Kelompok Meranti'}
                          {grp.kelompok_jenis === 'RC'      && 'Rimba Campuran (RC)'}
                          {grp.kelompok_jenis === 'KI'      && 'Kayu Indah (KI)'}
                        </td>
                      </tr>,
                      /* baris detail per kelas_diam */
                      ...grp.baris.map((r, di) => (
                        <tr key={`${gi}-${di}`} className={di%2===0?'':'bg-forest-900/20'}>
                          <td className="ctr text-[var(--c-text2)]">{rowNo+di+1}</td>
                          <td className="pl-4 text-[var(--c-text2)]">{r.kelas_diam_label}</td>
                          <td className="num font-mono">{fmtInt(r.saldo_awal_batang)}</td>
                          <td className="num font-mono">{fmtVol4(r.saldo_awal_volume)}</td>
                          <td className="num font-mono text-green-400">{fmtInt(r.masuk_batang)}</td>
                          <td className="num font-mono text-green-400">{fmtVol4(r.masuk_volume)}</td>
                          <td className="num font-mono text-amber-400">{fmtInt(r.keluar_batang)}</td>
                          <td className="num font-mono text-amber-400">{fmtVol4(r.keluar_volume)}</td>
                          <td className="num font-mono font-semibold">{fmtInt(r.saldo_akhir_batang)}</td>
                          <td className="num font-mono font-semibold">{fmtVol4(r.saldo_akhir_volume)}</td>
                        </tr>
                      )),
                      /* subtotal per kelompok */
                      <tr key={`sub-${gi}`} className="bg-forest-800/50 font-semibold border-t border-[var(--c-border)]">
                        <td colSpan={2} className="text-right text-[10px] uppercase tracking-wider text-[var(--c-text2)] pr-3">
                          Jumlah {grp.kelompok_jenis}
                        </td>
                        <td className="num font-mono">{fmtInt(grp.subtotal.saldo_awal_b)}</td>
                        <td className="num font-mono">{fmtVol(grp.subtotal.saldo_awal_v)}</td>
                        <td className="num font-mono text-green-400">{fmtInt(grp.subtotal.masuk_b)}</td>
                        <td className="num font-mono text-green-400">{fmtVol(grp.subtotal.masuk_v)}</td>
                        <td className="num font-mono text-amber-400">{fmtInt(grp.subtotal.keluar_b)}</td>
                        <td className="num font-mono text-amber-400">{fmtVol(grp.subtotal.keluar_v)}</td>
                        <td className="num font-mono">{fmtInt(grp.subtotal.saldo_akhir_b)}</td>
                        <td className="num font-mono">{fmtVol(grp.subtotal.saldo_akhir_v)}</td>
                      </tr>,
                    ]
                  })}
                  {/* Grand Total */}
                  <tr className="bg-amber-900/30 font-bold text-sm border-t-2 border-amber-500/40">
                    <td colSpan={2} className="text-right uppercase tracking-wider text-amber-400 pr-3">
                      GRAND TOTAL
                    </td>
                    <td className="num font-mono">{fmtInt(data.total.saldo_awal_b)}</td>
                    <td className="num font-mono">{fmtVol(data.total.saldo_awal_v)}</td>
                    <td className="num font-mono text-green-400">{fmtInt(data.total.masuk_b)}</td>
                    <td className="num font-mono text-green-400">{fmtVol(data.total.masuk_v)}</td>
                    <td className="num font-mono text-amber-400">{fmtInt(data.total.keluar_b)}</td>
                    <td className="num font-mono text-amber-400">{fmtVol(data.total.keluar_v)}</td>
                    <td className="num font-mono">{fmtInt(data.total.saldo_akhir_b)}</td>
                    <td className="num font-mono">{fmtVol(data.total.saldo_akhir_v)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {!data && !loading && (
        <div className="card flex items-center justify-center py-20 text-[var(--c-text2)]">
          <div className="text-center">
            <FileText size={40} className="mx-auto mb-3 opacity-20"/>
            <p className="text-sm">Pilih periode dan klik "Hitung LMKB"</p>
          </div>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB REKAP PENJUALAN
// ════════════════════════════════════════════════════════

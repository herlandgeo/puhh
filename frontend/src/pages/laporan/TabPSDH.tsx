/**
 * PSDH/DR - hitungan PNBP per No. LHP × spesies × sortimen (wajib pemerintah).
 * Tarif satuan diisi per LHP (TarifLhp.tsx); LHP tanpa tarif = estimasi kosong.
 */
import { useState, useEffect, type CSSProperties } from 'react'
import { Receipt, RefreshCw, Upload, FileSpreadsheet } from 'lucide-react'
import api, { tampilGalat } from '../../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtRp, fmtTgl, fmtNum } from '../../utils/fmt'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { useAuth } from '../../hooks/useAuth'
import { TabelTarifLhp, useRincianLhp, tarifBerubah, kunciTarif, simpanTarifLhp, ModalUnggahTarif, urlLaporanPsdh } from './TarifLhp'
import TombolPratinjau from '../../components/TombolPratinjau'
import SorotLhp from '../../components/KartuLhp'
import { unduhBerkas } from '../../utils/preview'
import { useLebarKolom } from '../../hooks/useLebarKolom'

import type { Rec } from '../../types/data'
/** Ringkasan pengajuan memuat `no_lhp=<nomor>` diapit spasi, ·, koma, `(` atau `)` (lihat persetujuan.rs ringkas). */
function cocokLhp(ringkasan: unknown, no: string) {
  const teks = String(ringkasan || '')
  const i = teks.indexOf('no_lhp=' + no)
  if (i < 0) return false
  const sebelum = i === 0 ? ' ' : teks[i - 1]
  const sesudah = teks[i + 7 + no.length] ?? ')'
  return ' ·,('.includes(sebelum) && ' ,)'.includes(sesudah)
}

/** Pengajuan untuk No. LHP ini: penanda `no_lhp` di isi pengajuan, atau (cadangan) ringkasannya. */
function cocokPengajuan(p: Rec, no: string) {
  return p.kunci?.no_lhp != null ? String(p.kunci.no_lhp).trim() === no : cocokLhp(p.ringkasan, no)
}
const ambilPengajuanPsdh = () =>
  api.get('/persetujuan/terbuka', { params: { awalan: '/api/laporan/psdh' }, silent: true })
    .then(r => (r.data?.data || []) as Rec[])

const judulKunci = (p?: Rec) => p ? `Terkunci: menunggu persetujuan pengajuan No. ${p.id} oleh ${p.diajukan_nama || '-'}` : undefined

export function TabPSDH() {
  const { hasRole } = useAuth()
  const [mode,    setMode]    = useState('lhp')   // 'lhp' (produksi) | 'skshhk' (penjualan) | 'stapel'
  const [data,    setData]    = useState<Rec | null>(null)
  const [stapel,  setStapel]  = useState<Rec | null>(null)
  const [stapelModal, setStapelModal] = useState<Rec | null>(null)
  const [lhp,     setLhp]     = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter,  setFilter]  = useState({ status: '' })
  const [lhpModal, setLhpModal] = useState<boolean | string | null>(null)  // null | true | no_lhp string
  const [tahun, setTahun] = useState('')          // filter tahun LHP (mode per LHP & ekspor)
  const [unggah, setUnggah] = useState(false)
  // pengajuan PSDH/DR (siapa pun pengajunya) yang belum diputus: tampil "Menunggu persetujuan" untuk semua
  const [pending, setPending] = useState<Rec[]>([])
  const pengajuanLhp = (no: string) => pending.filter((p: Rec) => cocokPengajuan(p, no))
  const menungguLhp = (no: string) => pengajuanLhp(no).length > 0
  // terkunci = diajukan orang lain; pengaju sendiri & superadmin tetap boleh membuka
  const kunciLhp = (no: string) => hasRole('superadmin') ? undefined : pengajuanLhp(no).find((p: Rec) => !p.milik)
  const unggahMenunggu = pending.filter((p: Rec) => String(p.jalur || '').includes('/tarif-lhp/upload')).length
  // kolom teks panjang bisa digeser lebarnya (No. LHP bisa sampai ±50 karakter)
  const kl = useLebarKolom('psdh', { no_lhp: 340, no_skshhk: 150, pembeli: 200 })

  const load = async () => {
    setLoading(true)
    ambilPengajuanPsdh().then(setPending).catch(() => {})
    try {
      if (mode === 'skshhk') {
        const { data } = await api.get('/laporan/psdh', { params: filter })
        setData(data)
      } else if (mode === 'stapel') {
        const { data } = await api.get('/laporan/psdh/stapel')
        setStapel(data)
      } else {
        // LHP stapel ikut tampil di daftar per No. LHP (tarifnya tetap di t_psdh_stapel)
        const [{ data }, st] = await Promise.all([
          api.get('/laporan/psdh/lhp-list'),
          api.get('/laporan/psdh/stapel').catch(() => null),
        ])
        setLhp(data)
        if (st) setStapel(st.data)
      }
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [mode, filter]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  // Baris LHP terfilter status (client-side).
  const lhpSemua: Rec[] = lhp ? [...(lhp as Rec[]), ...((stapel?.rows || []) as Rec[]).map((r: Rec) => ({ ...r, stapel: true, tarif_lengkap: !!r.tarif_ada }))] : []
  const lhpRows = lhpSemua.filter((r: Rec) =>
    (!tahun || String(new Date(r.tanggal_lhp).getFullYear()) === tahun) &&
    (!filter.status || (filter.status === 'Belum'
      ? (r.status_psdh === 'Belum' || r.status_dr === 'Belum')
      : (r.status_psdh === 'Bayar' && r.status_dr === 'Bayar'))))
  const lhpSum = lhpRows.reduce((a: Rec, r: Rec) => ({
    vol: a.vol + (r.volume_m3 || 0), psdh: a.psdh + (r.estimasi_psdh || 0),
    dr: a.dr + (r.estimasi_dr || 0),
    belum: a.belum + (r.status_psdh === 'Belum' ? 1 : 0),
  }), { vol: 0, psdh: 0, dr: 0, belum: 0 })
  const lhpBelumTarif = lhpSemua.filter((r: Rec) => r.tarif_lengkap === false).length

  const isLhp = mode === 'lhp'
  const isStapel = mode === 'stapel'
  // Baris stapel terfilter tahun & status (client-side), ringkasan dihitung dari yang tampil.
  const stapelRows = ((stapel?.rows || []) as Rec[]).filter((r: Rec) =>
    (!tahun || String(r.tanggal_lhp || '').slice(0, 4) === tahun) &&
    (!filter.status || (filter.status === 'Belum'
      ? (r.status_psdh === 'Belum' || r.status_dr === 'Belum')
      : (r.status_psdh === 'Bayar' && r.status_dr === 'Bayar'))))
  const stapelSum = stapelRows.reduce((a: Rec, r: Rec) => ({
    belum: a.belum + (r.status_psdh === 'Belum' || r.status_dr === 'Belum' ? 1 : 0),
    total_volume: a.total_volume + (r.volume_m3 || 0),
    estimasi_psdh: a.estimasi_psdh + (r.estimasi_psdh || 0), estimasi_dr: a.estimasi_dr + (r.estimasi_dr || 0),
  }), { belum: 0, total_volume: 0, estimasi_psdh: 0, estimasi_dr: 0 })
  // Spinner penuh hanya saat data belum pernah ada; muat ulang membiarkan baris lama tampil
  // (diredupkan) supaya tinggi tabel tidak menciut-melebar ("bergetar").
  const memuatAwal = loading && (isLhp ? !lhp : isStapel ? !stapel : !data)
  const redup: CSSProperties = { opacity: loading ? 0.55 : 1, transition: 'opacity .15s' }
  const sum = isLhp
    ? { belum: lhpSum.belum, total_volume: lhpSum.vol, estimasi_psdh: lhpSum.psdh, estimasi_dr: lhpSum.dr }
    : isStapel ? stapelSum : data?.summary
  const belumTarif = isLhp ? lhpBelumTarif
    : isStapel ? stapelRows.filter((r: Rec) => !r.tarif_ada).length
    : (data?.summary?.tarif_kosong || 0)

  return (
    <div className="space-y-4">
      {/* Mode: per LHP (produksi) atau per SKSHHK (penjualan) */}
      <div className="flex gap-1 p-1 rounded-xl w-fit" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {[['lhp','Per No. LHP (Produksi)'],['skshhk','Per SKSHHK (Penjualan)'],['stapel','Stapel']].map(([k,l]) => (
          <button key={k} onClick={() => setMode(k)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all"
            style={{ background: mode===k?'var(--c-surface)':'transparent',
                     color: mode===k?'var(--c-accent)':'var(--c-text2)',
                     boxShadow: mode===k?'var(--shadow-sm)':'none' }}>{l}</button>
        ))}
      </div>

      {/* Summary — selalu dirender (nilai '…' saat memuat) supaya tabel di bawahnya tidak melompat */}
      {(
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            ['Belum Bayar',    sum ? (sum.belum_bayar ?? sum.belum) : '…',   true],
            ['Total Volume',   sum ? fmtVol(sum.total_volume)+' m³' : '…', false],
            ['Est. PSDH',      sum ? fmtRp(sum.estimasi_psdh) : '…', false],
            ['Est. DR',        sum ? fmtRp(sum.estimasi_dr) : '…', false],
          ].map(([l,v,warn]) => (
            <div key={l} className={`card p-3 ${warn?'border-amber-500/40':''}`}>
              <div className="text-[11px] uppercase tracking-widest text-[var(--c-text2)]">{l}</div>
              <div className={`font-display font-bold text-lg mt-0.5 ${warn?'text-amber-400':''}`}>{v}</div>
            </div>
          ))}
        </div>
      )}

      {/* Filter */}
      <div className="card p-3 flex flex-wrap gap-3 items-center">
        {(isLhp || isStapel) && (
          <label className="flex items-center gap-1 text-xs">Tahun LHP
            <select className="input w-auto text-xs py-1" value={tahun} onChange={e => setTahun(e.target.value)}>
              <option value="">Semua tahun</option>
              {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        )}
        <label className="label mb-0">Status:</label>
        {['','Belum','Bayar'].map(s => (
          <button key={s}
            className={`btn btn-sm ${filter.status===s?'btn-primary':'btn-secondary'}`}
            onClick={() => setFilter(f=>({...f, status:s}))}>
            {s||'Semua'}
          </button>
        ))}
        <div className="ml-auto flex flex-wrap gap-2">
          {hasRole('operator') && (
            <>
              <button className="btn btn-primary btn-sm" onClick={() => setLhpModal(true)}>
                <Receipt size={13}/> Tarif & Bayar per LHP
              </button>
              {!isStapel && <button className="btn btn-secondary btn-sm" onClick={() => setUnggah(true)} title="Isi tarif banyak LHP sekaligus lewat Excel">
                <Upload size={13}/> Unggah Excel
              </button>}
            </>
          )}
          <TombolPratinjau judul="Pratinjau laporan & rekap PSDH/DR per LHP"
            target={() => urlLaporanPsdh({ tahun, status: filter.status })} />
          <button className="btn btn-secondary btn-sm" title="Ekspor laporan & rekap PSDH/DR per LHP (Excel: rekap, rincian, per spesies)"
            onClick={() => unduhBerkas(urlLaporanPsdh({ tahun, status: filter.status }))}>
            <FileSpreadsheet size={13}/> Ekspor
          </button>
          <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat
          </button>
        </div>
      </div>

      {/* Tabel - stapel (terpisah dari batang) */}
      {isStapel ? (
        <div className="card overflow-hidden">
          <div className="px-4 py-2 text-[11px] flex items-center gap-1.5"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            <Receipt size={12}/> Kayu stapel dihitung <b>terpisah</b> dari batang: per No. LHP stapel, volume = Σ tumpukan. Tarif & pembayaran diisi per No. LHP stapel.
          </div>
          <div className="overflow-x-auto">
            <table className="tbl whitespace-nowrap" style={redup}>
              <thead>
                <tr>
                  <th style={kl.th('no_lhp')}>No. LHP Stapel{kl.pegangan('no_lhp')}</th><th>Tanggal</th>
                  <th className="num">Tumpukan</th><th className="num">Volume (m³)</th>
                  <th className="num">Tarif PSDH (Rp/m³)</th><th className="num">Tarif DR /m³</th>
                  <th className="num">Est. PSDH (Rp)</th><th className="num">Est. DR (Rp)</th><th>PSDH</th><th>DR</th>
                  {hasRole('operator') && <th className="ctr">Tarif & Bayar</th>}
                </tr>
              </thead>
              <tbody>
                {memuatAwal ? (
                  <tr><td colSpan={11} className="text-center" style={{ height: 360 }}><div className="flex justify-center"><Spinner/></div></td></tr>
                ) : !stapelRows.length ? (
                  <tr><td colSpan={11}><EmptyState/></td></tr>
                ) : stapelRows.map((r: Rec) => (
                  <tr key={r.no_lhp}>
                    <td className="font-mono text-xs truncate" style={kl.td('no_lhp')}>
                      <SorotLhp no={r.no_lhp} />
                      {!r.tarif_ada && <span className="ml-1 text-amber-400" title="Tarif stapel belum diisi">*</span>}
                      {menungguLhp(r.no_lhp) && <span className="badge badge-amber ml-1">Menunggu persetujuan</span>}
                    </td>
                    <td className="text-xs">{fmtTgl(r.tanggal_lhp)}</td>
                    <td className="num font-mono text-xs">{r.tumpukan}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                    <td className="num font-mono text-xs">{r.tarif_psdh_rp == null ? '-' : fmtRp(r.tarif_psdh_rp)}</td>
                    <td className="num font-mono text-xs">
                      {r.tarif_dr_nilai == null ? '-' : `${r.tarif_dr_mata_uang === 'USD' ? 'US$ ' : ''}${fmtNum(r.tarif_dr_nilai, 2)}`}
                    </td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh)}</td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr)}</td>
                    <td>{menungguLhp(r.no_lhp) ? <span className="badge badge-amber">Menunggu persetujuan</span> : <StatusBayar status={r.status_psdh} ntpn={r.ntpn_psdh} tanggal={r.tanggal_psdh} />}</td>
                    <td>{menungguLhp(r.no_lhp) ? <span className="badge badge-amber">Menunggu persetujuan</span> : <StatusBayar status={r.status_dr} ntpn={r.ntpn_dr} tanggal={r.tanggal_dr} />}</td>
                    {hasRole('operator') && (
                      <td className="ctr">
                        <button className="btn btn-secondary btn-sm p-1.5" onClick={() => setStapelModal(r)}
                          disabled={!!kunciLhp(r.no_lhp)} title={judulKunci(kunciLhp(r.no_lhp)) || 'Tarif & bayar'}>
                          <Receipt size={12}/>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : isLhp ? (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="tbl whitespace-nowrap" style={redup}>
              <thead>
                <tr>
                  <th style={kl.th('no_lhp')}>No. LHP{kl.pegangan('no_lhp')}</th><th>Tanggal</th><th className="num">Batang</th>
                  <th className="num">Volume (m³)</th><th>Tarif</th><th className="num">Est. PSDH (Rp)</th>
                  <th className="num">Est. DR (Rp)</th><th>PSDH</th><th>DR</th>
                  {hasRole('operator') && <th className="ctr">Tarif & Bayar</th>}
                </tr>
              </thead>
              <tbody>
                {memuatAwal ? (
                  <tr><td colSpan={10} className="text-center" style={{ height: 360 }}><div className="flex justify-center"><Spinner/></div></td></tr>
                ) : !lhpRows.length ? (
                  <tr><td colSpan={10}><EmptyState/></td></tr>
                ) : lhpRows.map((r: Rec,i: number) => (
                  <tr key={i}>
                    <td className="font-mono text-xs truncate" style={kl.td('no_lhp')}>
                      <SorotLhp no={r.no_lhp} />
                      {r.stapel && <span className="badge badge-blue ml-1">Stapel</span>}
                      {r.tarif_lengkap === false && <span className="ml-1 text-amber-400" title="Sebagian spesies/sortimen belum diisi tarifnya">*</span>}
                      {menungguLhp(r.no_lhp) && <span className="badge badge-amber ml-1">Menunggu persetujuan</span>}
                    </td>
                    <td className="text-xs">{fmtTgl(r.tanggal_lhp)}</td>
                    <td className="num font-mono text-xs">{r.stapel ? `${r.tumpukan} tumpukan` : r.batang}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                    <td className="text-xs">
                      <span className={`badge ${r.tarif_lengkap ? 'badge-green' : r.tarif_terisi > 0 ? 'badge-amber' : 'badge-red'}`}>
                        {r.tarif_lengkap ? 'Lengkap' : !r.stapel && r.tarif_terisi > 0 ? `${r.tarif_terisi}/${r.tarif_grup}` : 'Belum diisi'}
                      </span>
                    </td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh)}</td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr)}</td>
                    <td>{menungguLhp(r.no_lhp) ? <span className="badge badge-amber">Menunggu persetujuan</span> : <StatusBayar status={r.status_psdh} ntpn={r.ntpn_psdh} tanggal={r.tanggal_psdh} />}</td>
                    <td>{menungguLhp(r.no_lhp) ? <span className="badge badge-amber">Menunggu persetujuan</span> : <StatusBayar status={r.status_dr} ntpn={r.ntpn_dr} tanggal={r.tanggal_dr} />}</td>
                    {hasRole('operator') && (
                      <td className="ctr">
                        <button className="btn btn-secondary btn-sm p-1.5" onClick={() => r.stapel ? setStapelModal(r) : setLhpModal(r.no_lhp)}
                          disabled={!!kunciLhp(r.no_lhp)} title={judulKunci(kunciLhp(r.no_lhp)) || 'Tarif & bayar'}>
                          <Receipt size={12}/>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      <div className="card overflow-hidden">
        <div className="px-4 py-2 text-[11px] flex items-center gap-1.5"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
          <Receipt size={12}/> Status PSDH/DR di sini <b>otomatis</b> mengikuti pembayaran per No. LHP (batang yang sama). Input dilakukan di mode <b>Per No. LHP</b>.
        </div>
        <div className="overflow-x-auto">
          <table className="tbl whitespace-nowrap" style={redup}>
            <thead>
              <tr>
                <th style={kl.th('no_skshhk')}>No. SKSHHK{kl.pegangan('no_skshhk')}</th>
                <th>Tanggal</th>
                <th style={kl.th('pembeli')}>Pembeli{kl.pegangan('pembeli')}</th>
                <th>Kel.</th>
                <th>Spesies</th>
                <th>Sortimen</th>
                <th className="num">Volume (m³)</th>
                <th className="num">Est. PSDH (Rp)</th>
                <th className="num">Est. DR (Rp)</th>
                <th>PSDH</th>
                <th>DR</th>
              </tr>
            </thead>
            <tbody>
              {memuatAwal ? (
                <tr><td colSpan={11} className="text-center" style={{ height: 360 }}><div className="flex justify-center"><Spinner/></div></td></tr>
              ) : !data?.rows?.length ? (
                <tr><td colSpan={11}><EmptyState/></td></tr>
              ) : data.rows.map((r: Rec,i: number) => (
                <tr key={i}>
                  <td className="font-mono text-xs truncate" style={kl.td('no_skshhk')} title={r.no_skshhk}>
                    {r.no_skshhk}
                    {r.tarif_lengkap === false && <span className="ml-1 text-amber-400" title="Tarif LHP asal batang belum (lengkap) diisi">*</span>}
                  </td>
                  <td className="text-xs">{fmtTgl(r.tanggal_skshhk)}</td>
                  <td className="text-sm truncate" style={kl.td('pembeli')} title={r.pembeli}>{r.pembeli}</td>
                  <td><span className={`badge ${r.kelompok_jenis==='Meranti'?'badge-green':'badge-amber'}`}>
                    {r.kelompok_jenis==='RC'?'RC':'Mer'}
                  </span></td>
                  <td className="text-xs">{r.jenis}</td>
                  <td className="text-xs font-mono">{r.sortimen}</td>
                  <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                  <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh_idr)}</td>
                  <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr_idr)}</td>
                  <td>
                    <span className={`badge ${r.status_psdh==='Bayar'?'badge-green':'badge-red'}`}>
                      {r.status_psdh}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${r.status_dr==='Bayar'?'badge-green':'badge-red'}`}>
                      {r.status_dr}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Peringatan tarif LHP belum diisi — di BAWAH tabel: muncul setelah data datang tanpa menggeser tabel */}
      {belumTarif > 0 && (
        <div className="card p-3 border-amber-500/50 bg-amber-500/10 flex items-start gap-2">
          <span className="text-amber-400 text-lg leading-none">⚠</span>
          <div className="text-xs text-amber-300">
            <b>{belumTarif} {isLhp ? 'No. LHP' : isStapel ? 'No. LHP stapel' : 'baris SKSHHK'} belum lengkap tarifnya</b> (bertanda <b>*</b>).
            Estimasi hanya dihitung dari spesies yang sudah bertarif, sisanya <b>kosong</b> (tidak ditebak).
            {isStapel
              ? <>Isi tarif satuan stapel lewat tombol <b>Tarif & Bayar</b> di baris tabel.</>
              : <>Isi tarif satuan sesuai dokumen LHP lewat tombol <b>Tarif & Bayar</b> atau <b>Master → Tarif PSDH/DR</b>.</>}
          </div>
        </div>
      )}

      {unggahMenunggu > 0 && (
        <div className="card p-3 border-amber-500/50 bg-amber-500/10 text-xs text-amber-300">
          <b>{unggahMenunggu} unggahan Excel tarif/pembayaran PSDH/DR</b> menunggu persetujuan. Data belum berubah sampai disetujui.
        </div>
      )}

      {stapelModal && <ModalStapel baris={stapelModal}
                  onClose={() => setStapelModal(null)} onSaved={() => { setStapelModal(null); load() }} />}
      {unggah && <ModalUnggahTarif onClose={() => setUnggah(false)} onSaved={() => { setUnggah(false); load() }} />}
      {lhpModal && <InputLHPModal
                  initialLhp={typeof lhpModal === 'string' ? lhpModal : ''}
                  onClose={()=>setLhpModal(null)} onSaved={()=>{setLhpModal(null);load()}} onDiajukan={load}
                  onStapel={(b: Rec) => {
                    const k = kunciLhp(b.no_lhp)
                    if (k) return toast.error(judulKunci(k)!)
                    setLhpModal(null); setStapelModal(b)
                  }} />}
    </div>
  )
}
/** Lencana status bayar + NTPN & tanggal bayar di bawahnya (bila sudah dicatat). */
function StatusBayar({ status, ntpn, tanggal }: { status: string; ntpn?: string | null; tanggal?: string | null }) {
  return (
    <div className="leading-tight">
      <span className={`badge ${status==='Bayar'?'badge-green':'badge-red'}`}>{status}</span>
      {ntpn && <div className="font-mono text-[11px] mt-0.5" style={{ color:'var(--c-text2)' }} title="NTPN">{ntpn}</div>}
      {tanggal && <div className="text-[11px]" style={{ color:'var(--c-text2)' }} title="Tanggal bayar">{fmtTgl(tanggal)}</div>}
    </div>
  )
}

/** Tarif satuan + billing/NTPN satu No. LHP stapel (`PUT /laporan/psdh/stapel`). */
function ModalStapel({ baris, onClose, onSaved }: { baris: Rec; onClose: () => void; onSaved: () => void }) {
  const awal = {
    psdh_rp: baris.tarif_psdh_rp == null ? '' : String(baris.tarif_psdh_rp),
    dr_nilai: baris.tarif_dr_nilai == null ? '' : String(baris.tarif_dr_nilai),
    dr_mata_uang: baris.tarif_dr_mata_uang || 'IDR',
    kurs_usd: baris.tarif_kurs_usd == null ? '' : String(baris.tarif_kurs_usd),
    kode_billing_psdh: baris.kode_billing_psdh || '', ntpn_psdh: baris.ntpn_psdh || '', tanggal_psdh: tglIso(baris.tanggal_psdh),
    kode_billing_dr: baris.kode_billing_dr || '', ntpn_dr: baris.ntpn_dr || '', tanggal_dr: tglIso(baris.tanggal_dr),
  }
  const [form, setForm] = useState(awal)
  const [saving, setSaving] = useState(false)
  const ubah = (Object.keys(form) as (keyof typeof form)[]).some(k => form[k] !== awal[k])
  // "10.125,5" (gaya Indonesia) atau "10125.5"; kosong = null
  const angka = (v: string) => {
    const t = v.trim()
    const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
    return t === '' || Number.isNaN(n) ? null : n
  }
  const est = (t: number | null) => t == null ? null : Math.round((baris.volume_m3 || 0) * t)
  const kurs = form.dr_mata_uang === 'USD' ? (angka(form.kurs_usd) || 16000) : 1
  const drRp = angka(form.dr_nilai)

  const simpan = async () => {
    setSaving(true)
    try {
      const { data: hasil } = await api.put('/laporan/psdh/stapel', {
        no_lhp: baris.no_lhp, ...form,
        psdh_rp: angka(form.psdh_rp), dr_nilai: angka(form.dr_nilai), kurs_usd: angka(form.kurs_usd),
      })
      if (hasil?.menunggu_persetujuan) toast('Diajukan — menunggu persetujuan', { icon: '⏳' })
      else toast.success('Tarif & pembayaran stapel tersimpan')
      onSaved()
    } catch (e) { tampilGalat(e, 'Gagal simpan') }
    finally { setSaving(false) }
  }
  const isi = (k: keyof typeof form, label: string, type = 'text') => (
    <Field label={label}>
      <input type={type} className={`input text-xs ${type === 'text' ? 'font-mono' : ''}`} value={form[k]}
        onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
    </Field>
  )

  return (
    <Modal open title="Tarif & Pembayaran PSDH/DR — Stapel" onClose={onClose} width="max-w-3xl">
      <div className="space-y-3">
        <div className="text-xs p-2 rounded" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
          <div className="font-mono">{baris.no_lhp}</div>
          <div style={{ color: 'var(--c-text2)' }}>
            {fmtTgl(baris.tanggal_lhp)} · {baris.tumpukan} tumpukan · <b>{fmtVol(baris.volume_m3)} m³</b>
          </div>
        </div>
        <div>
          <div className="text-xs font-semibold mb-1 uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>Tarif satuan sesuai dokumen LHP</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {isi('psdh_rp', 'PSDH (Rp/m³)')}
            {isi('dr_nilai', 'DR per m³')}
            <Field label="Mata uang DR">
              <select className="input text-xs" value={form.dr_mata_uang} onChange={e => setForm(f => ({ ...f, dr_mata_uang: e.target.value }))}>
                <option value="IDR">IDR</option><option value="USD">USD</option>
              </select>
            </Field>
            {form.dr_mata_uang === 'USD' ? isi('kurs_usd', 'Kurs USD (kosong = 16.000)') : <div />}
          </div>
          <div className="text-[11px] mt-1" style={{ color:'var(--c-text2)' }}>
            Estimasi: PSDH <b>{fmtRp(est(angka(form.psdh_rp)))}</b> · DR <b>{fmtRp(drRp == null ? null : est(drRp * kurs))}</b>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[var(--c-border)] pt-2">
          <div>
            <div className="text-xs font-semibold text-green-400 mb-1 uppercase tracking-wider">PSDH</div>
            <div className="grid grid-cols-3 gap-2">
              {isi('kode_billing_psdh', 'Kode Billing')}{isi('ntpn_psdh', 'NTPN')}{isi('tanggal_psdh', 'Tanggal Bayar', 'date')}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold text-amber-400 mb-1 uppercase tracking-wider">Dana Reboisasi (DR)</div>
            <div className="grid grid-cols-3 gap-2">
              {isi('kode_billing_dr', 'Kode Billing')}{isi('ntpn_dr', 'NTPN')}{isi('tanggal_dr', 'Tanggal Bayar', 'date')}
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1 border-t border-[var(--c-border)]">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={simpan} disabled={saving || !ubah}>
            {saving ? <><Spinner size={14}/> Menyimpan…</> : 'Simpan'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

const BILLING_KOSONG = {
  kode_billing_psdh:'', ntpn_psdh:'', tanggal_psdh:'',
  kode_billing_dr:'',   ntpn_dr:'',   tanggal_dr:'',
}
const tglIso = (v: unknown) => {
  if (!v) return ''
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? String(v).slice(0, 10) : d.toISOString().slice(0, 10)
}

/** Tarif satuan (per spesies × sortimen) + billing/NTPN satu No. LHP. */
function InputLHPModal({ onClose, onSaved, onDiajukan, onStapel, initialLhp = '' }: { onClose: () => void; onSaved: () => void; onDiajukan: () => void; onStapel: (baris: Rec) => void; initialLhp?: string }) {
  const { hasRole } = useAuth()
  const [lhpList, setLhpList] = useState<Rec[]>([])
  const [stapelList, setStapelList] = useState<Rec[]>([])
  const [kunciOrang, setKunciOrang] = useState<Rec | undefined>()
  const [noLhp,   setNoLhp]   = useState(initialLhp)
  const { detail, tarif, setTarif, awal, memuat, muat } = useRincianLhp(noLhp)
  const [saving,  setSaving]  = useState(false)
  const [form, setForm] = useState(BILLING_KOSONG)
  const [formAwal, setFormAwal] = useState(BILLING_KOSONG)

  useEffect(() => {
    api.get('/laporan/psdh/lhp-list').then(r => setLhpList(r.data)).catch(() => {})
    api.get('/laporan/psdh/stapel').then(r => setStapelList(r.data?.rows || [])).catch(() => {})
  }, [])
  // LHP stapel punya isian sendiri (satu tarif per LHP stapel): buka modal stapel
  const pilihLhp = (no: string) => {
    const st = stapelList.find(x => x.no_lhp === no)
    if (st) onStapel(st)
    else setNoLhp(no)
  }
  useEffect(() => {
    const b = detail?.billing || {}
    const f = {
      kode_billing_psdh: b.kode_billing_psdh || '', ntpn_psdh: b.ntpn_psdh || '', tanggal_psdh: tglIso(b.tanggal_psdh),
      kode_billing_dr: b.kode_billing_dr || '', ntpn_dr: b.ntpn_dr || '', tanggal_dr: tglIso(b.tanggal_dr),
    }
    setForm(f); setFormAwal(f)
  }, [detail])

  // pengajuan admin yang masih menunggu untuk LHP ini (id pengajuan tarif & billing)
  const [tahan, setTahan] = useState<{ tarif?: number; billing?: number } | null>(null)
  const [versi, setVersi] = useState(0)

  // isian yang masih menunggu persetujuan ditampilkan lagi di tempatnya, supaya tidak tampak hilang
  useEffect(() => {
    if (!detail || !noLhp) return
    let aktif = true
    ambilPengajuanPsdh().then(async semua => {
      const lhpIni = semua.filter(p => cocokPengajuan(p, noLhp))
      if (!aktif) return
      setKunciOrang(hasRole('superadmin') ? undefined : lhpIni.find(p => !p.milik))
      const daftar = lhpIni.filter(p => p.milik)
      const t = daftar.find(p => p.jalur === '/api/laporan/psdh/tarif-lhp')
      const b = daftar.find(p => p.jalur === '/api/laporan/psdh/input-lhp')
      if (!t && !b) { setTahan(null); return }
      const [dt, db] = await Promise.all([
        t ? api.get('/persetujuan/' + t.id) : null,
        b ? api.get('/persetujuan/' + b.id) : null,
      ])
      if (!aktif) return
      if (dt) {
        const isi: Rec[] = dt.data?.data?.badan_json?.tarif || []
        setTarif(p => {
          const baru = { ...p }
          for (const x of isi) baru[kunciTarif(x)] = { psdh_rp: String(x.psdh_rp ?? ''), dr_nilai: String(x.dr_nilai ?? ''),
            dr_mata_uang: String(x.dr_mata_uang || 'IDR'), kurs_usd: String(x.kurs_usd ?? '') }
          return baru
        })
      }
      if (db) {
        const j: Rec = db.data?.data?.badan_json || {}
        setForm(f => {
          const g = { ...f }
          for (const k of Object.keys(BILLING_KOSONG) as (keyof typeof BILLING_KOSONG)[]) if (j[k] != null) g[k] = String(j[k])
          return g
        })
      }
      setTahan({ tarif: t?.id, billing: b?.id })
    }).catch(() => {})
    return () => { aktif = false }
  }, [detail, noLhp, versi]) // eslint-disable-line react-hooks/exhaustive-deps -- hasRole/setTarif tidak perlu memicu muat ulang

  const ubahTarif = tarifBerubah(awal, tarif)
  const ubahBilling = (Object.keys(form) as (keyof typeof form)[]).some(k => form[k] !== formAwal[k])

  const handleSave = async () => {
    if (!noLhp || !detail) return toast.error('Pilih No. LHP dulu')
    if (!ubahTarif && !ubahBilling) return toast('Tidak ada perubahan')
    setSaving(true)
    try {
      const pesan: string[] = []
      let menunggu = false
      if (ubahTarif) {
        const r = await simpanTarifLhp(noLhp, detail.rows, tarif)
        if (r.menunggu_persetujuan) menunggu = true
        pesan.push(r.menunggu_persetujuan ? 'tarif' : 'tarif ' + r.disimpan + ' baris' + (r.dihapus ? ', ' + r.dihapus + ' dihapus' : ''))
      }
      if (ubahBilling) {
        const { data } = await api.post('/laporan/psdh/input-lhp', { no_lhp: noLhp, ...form })
        if (data.menunggu_persetujuan) menunggu = true
        pesan.push(data.menunggu_persetujuan ? 'billing' : 'billing ' + data.updated + ' batang')
      }
      if (menunggu) {
        // tetap di modal: isian yang diajukan ditampilkan lagi dari pengajuan (lihat efek di bawah)
        toast('Diajukan, menunggu persetujuan: ' + pesan.join(' · '), { icon: '⏳' })
        setVersi(v => v + 1)
        onDiajukan()
      } else {
        toast.success('Tersimpan: ' + pesan.join(' · '))
        onSaved()
      }
    } catch (e) { tampilGalat(e, 'Gagal simpan') }
    finally { setSaving(false) }
  }

  const batalkan = async () => {
    if (!tahan) return
    setSaving(true)
    try {
      for (const id of [tahan.tarif, tahan.billing]) {
        if (id) await api.post('/persetujuan/' + id + '/batal')
      }
      toast.success('Pengajuan dibatalkan')
      setTahan(null)
      await muat()
      onDiajukan()
    } catch (e) { tampilGalat(e, 'Gagal membatalkan pengajuan') }
    finally { setSaving(false) }
  }
  const bil = (k: keyof typeof form, label: string, type = 'text') => (
    <Field label={label}>
      <input type={type} className={`input text-xs ${type === 'text' ? 'font-mono' : ''}`} value={form[k]}
        onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
    </Field>
  )

  return (
    <Modal open title="Tarif & Pembayaran PSDH/DR per No. LHP" onClose={onClose} width="max-w-6xl">
      <div className="space-y-3">
        <Field label="No. LHP *">
          <select className="input font-mono text-sm" value={noLhp} onChange={e => pilihLhp(e.target.value)}>
            <option value="">- Pilih No. LHP - (spesies, sortimen & volume ditarik otomatis)</option>
            {lhpList.map(l => (
              <option key={l.no_lhp} value={l.no_lhp}>
                {l.no_lhp} · {l.batang} batang · {fmtVol(l.volume_m3)} m³ · tarif {l.tarif_terisi}/{l.tarif_grup} · PSDH {l.status_psdh}
              </option>
            ))}
            {stapelList.length > 0 && (
              <optgroup label="LHP Stapel Meter">
                {stapelList.map(l => (
                  <option key={'st-' + l.no_lhp} value={l.no_lhp}>
                    {l.no_lhp} · stapel {l.tumpukan} tumpukan · {fmtVol(l.volume_m3)} m³ · PSDH {l.status_psdh}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Field>

        {kunciOrang && (
          <div className="card p-3 border-amber-500/50 bg-amber-500/10 text-xs text-amber-300">
            <b>Terkunci — menunggu persetujuan.</b> LHP ini sedang diajukan oleh <b>{kunciOrang.diajukan_nama || '-'}</b> (pengajuan No. {kunciOrang.id}).
            Isian bisa diubah lagi setelah pengajuan itu disetujui atau ditolak.
          </div>
        )}

        {tahan && (
          <div className="card p-3 border-amber-500/50 bg-amber-500/10 text-xs text-amber-300 flex flex-wrap items-center gap-2">
            <span className="flex-1">
              <b>Menunggu persetujuan superadmin.</b> Isian {[tahan.tarif && 'tarif', tahan.billing && 'billing/NTPN'].filter(Boolean).join(' dan ')} di bawah adalah yang Anda ajukan dan <b>belum tersimpan</b> ke data.
            </span>
            <button className="btn btn-secondary btn-sm" onClick={batalkan} disabled={saving}>Batalkan pengajuan</button>
          </div>
        )}
        {memuat && <div className="flex justify-center py-4"><Spinner/></div>}

        {detail && (
          <>
            <div>
              <div className="text-xs font-semibold mb-1 uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>
                Tarif satuan sesuai dokumen LHP
              </div>
              <TabelTarifLhp noLhp={noLhp} rows={detail.rows} tarif={tarif} setTarif={setTarif}
                bisaEdit={hasRole('operator')} lhpList={lhpList} />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[var(--c-border)] pt-2">
              <div>
                <div className="text-xs font-semibold text-green-400 mb-1 uppercase tracking-wider">PSDH</div>
                <div className="grid grid-cols-3 gap-2">
                  {bil('kode_billing_psdh', 'Kode Billing')}{bil('ntpn_psdh', 'NTPN')}{bil('tanggal_psdh', 'Tanggal Bayar', 'date')}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-amber-400 mb-1 uppercase tracking-wider">Dana Reboisasi (DR)</div>
                <div className="grid grid-cols-3 gap-2">
                  {bil('kode_billing_dr', 'Kode Billing')}{bil('ntpn_dr', 'NTPN')}{bil('tanggal_dr', 'Tanggal Bayar', 'date')}
                </div>
              </div>
            </div>
            <div className="text-[11px] text-[var(--c-text2)]">Billing/NTPN tersimpan ke semua batang LHP ini.</div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-1 border-t border-[var(--c-border)]">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving || !detail || !!tahan || !!kunciOrang || (!ubahTarif && !ubahBilling)}>
            {saving ? <><Spinner size={14}/> Menyimpan…</> : 'Simpan'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
function InputPSDHModal({ no_skshhk, onClose, onSaved }: { no_skshhk: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    no_skshhk,
    kode_billing_psdh:'', ntpn_psdh:'', tanggal_psdh:'',
    kode_billing_dr:'',   ntpn_dr:'',   tanggal_dr:'',
    nomor_elhp:'',
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post('/laporan/psdh/input', form)
      toast.success('Data PSDH/DR berhasil disimpan')
      onSaved()
    } catch(e) { tampilGalat(e, 'Gagal simpan') }
    finally { setSaving(false) }
  }

  return (
    <Modal open title={`Input PSDH/DR - ${no_skshhk}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="text-xs text-[var(--c-text2)] bg-forest-900/50 p-3 rounded border border-[var(--c-border)]">
          Masukkan nomor billing dan NTPN dari SIPNBP/SIMPONI.
        </div>
        <Field label="No. eLHP">
          <input className="input font-mono text-sm" placeholder="001/ITCIKU/LHP-KBS/2024"
            value={form.nomor_elhp} onChange={e=>setForm(f=>({...f,nomor_elhp:e.target.value}))} />
        </Field>
        <div className="border-t border-[var(--c-border)] pt-3">
          <div className="text-xs font-semibold text-green-400 mb-2 uppercase tracking-wider">PSDH</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Kode Billing PSDH">
              <input className="input font-mono text-xs" value={form.kode_billing_psdh}
                onChange={e=>setForm(f=>({...f,kode_billing_psdh:e.target.value}))} />
            </Field>
            <Field label="NTPN PSDH">
              <input className="input font-mono text-xs" value={form.ntpn_psdh}
                onChange={e=>setForm(f=>({...f,ntpn_psdh:e.target.value}))} />
            </Field>
            <Field label="Tanggal Bayar PSDH">
              <input type="date" className="input" value={form.tanggal_psdh}
                onChange={e=>setForm(f=>({...f,tanggal_psdh:e.target.value}))} />
            </Field>
          </div>
        </div>
        <div className="border-t border-[var(--c-border)] pt-3">
          <div className="text-xs font-semibold text-amber-400 mb-2 uppercase tracking-wider">Dana Reboisasi (DR)</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Kode Billing DR">
              <input className="input font-mono text-xs" value={form.kode_billing_dr}
                onChange={e=>setForm(f=>({...f,kode_billing_dr:e.target.value}))} />
            </Field>
            <Field label="NTPN DR">
              <input className="input font-mono text-xs" value={form.ntpn_dr}
                onChange={e=>setForm(f=>({...f,ntpn_dr:e.target.value}))} />
            </Field>
            <Field label="Tanggal Bayar DR">
              <input type="date" className="input" value={form.tanggal_dr}
                onChange={e=>setForm(f=>({...f,tanggal_dr:e.target.value}))} />
            </Field>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? <><Spinner size={14}/> Menyimpan…</> : 'Simpan PSDH/DR'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ════════════════════════════════════════════════════════
// TAB KIRIM EMAIL
// ════════════════════════════════════════════════════════

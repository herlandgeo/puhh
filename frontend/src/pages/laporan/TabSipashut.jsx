/**
 * SIPASHUT - produksi & penjualan kayu bulat, termasuk sub-tab Realisasi/Luasan per Petak,
 * Pelaporan per Batang, dan Pemanenan (wajib pemerintah).
 */
import React, { useState, useEffect } from 'react'
import { Download, ClipboardList, RefreshCw, FileSpreadsheet, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtInt, fmtRp, fmtTgl, fmtAngka, fmtVol4 } from '../../utils/fmt'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { useAuth } from '../../hooks/useAuth.jsx'
import { useConfirm } from '../../components/ConfirmModal'
import { tahunOptions } from '../../utils/tahun'

const BULAN_NM_SP = ['','Januari','Februari','Maret','April','Mei','Juni',
                     'Juli','Agustus','September','Oktober','November','Desember']
const KELAS_SP     = ['KBK','KBS','KB30','KB40','KB50','KB60']
const JENIS_LBL_SP = { jumlah:'Jumlah', Meranti:'Meranti', RC:'Rimba Campuran', KI:'Kayu Indah' }
function n0(v) { return Number(v || 0) }
function fmtSB(v) { const n = n0(v); return n === 0 ? '' : n.toLocaleString('id-ID') }
function fmtSV(v) { const n = n0(v); return n === 0 ? '' : n.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2}) }
function fmtSBz(v) { return n0(v).toLocaleString('id-ID') }
function fmtSVz(v) { return n0(v).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2}) }

// ── Shared table header untuk SIPASHUT ─────────────────────────────────────────
function SipashutTableHead() {
  const bdr = 'border-b border-r border-[var(--c-border)]'
  const th  = `px-1 py-1.5 text-center text-[10px] font-semibold ${bdr}`
  const thG = `px-1 py-1.5 text-center text-[10px] font-semibold border-b border-[var(--c-border)]`
  return (
    <thead>
      <tr style={{background:'#1e3a5f', color:'#fff'}}>
        <th className={`px-2 py-2 text-left text-xs font-semibold border-b border-r border-[var(--c-border)]`}
          style={{minWidth:200}} rowSpan={2}>Uraian</th>
        <th className={`px-2 py-2 text-center text-xs font-semibold ${bdr}`}
          style={{minWidth:100}} rowSpan={2}>Jenis Kayu</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KBK ≤19 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KBS 20-29 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB30 30-39 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB40 40-49 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB50 50-59 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB60 ≥60 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}
          style={{background:'rgba(255,200,50,0.25)'}}>Total (KB30-KB60)</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}
          style={{background:'rgba(100,180,255,0.18)'}}>Grand Total (KBS-KB60)</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold border-b border-[var(--c-border)]`} colSpan={2}
          style={{background:'rgba(120,220,140,0.28)'}}>Total Semua Kelas (KBK-KB60)</th>
      </tr>
      <tr style={{background:'#2a4a7f', color:'#dde'}}>
        {['KBK','KBS','KB30','KB40','KB50','KB60'].map(k => (
          <React.Fragment key={k}>
            <th className={th}>Btg</th>
            <th className={th}>m³</th>
          </React.Fragment>
        ))}
        <th className={th} style={{background:'rgba(255,200,50,0.18)'}}>Btg</th>
        <th className={th} style={{background:'rgba(255,200,50,0.18)'}}>m³</th>
        <th className={th} style={{background:'rgba(100,180,255,0.12)'}}>Btg</th>
        <th className={th} style={{background:'rgba(100,180,255,0.12)'}}>m³</th>
        <th className={th} style={{background:'rgba(120,220,140,0.18)'}}>Btg</th>
        <th className={thG} style={{background:'rgba(120,220,140,0.18)'}}>m³</th>
      </tr>
    </thead>
  )
}

// ── Baris data per kategori (4 sub-baris: Jumlah + 3 jenis) ────────────────────
function SipashutKatRows({ kat, isTotal }) {
  const TIPE_BG = {
    lhp:       '#dbeeff',
    penjualan: '#fff0f0',
    bucking:   '#fff8ed',
  }
  const TIPE_BADGE = {
    lhp:       { bg:'#1a6bb5', label:'LHP' },
    penjualan: { bg:'#b51a1a', label:'PENJ' },
    bucking:   { bg:'#b56a00', label:'BUCK' },
  }
  const bdr = 'border-b border-r border-[var(--c-border)]'

  const badge = TIPE_BADGE[kat.tipe] || { bg:'#444', label:kat.tipe }
  const katBg = isTotal ? '#fef9ec' : (TIPE_BG[kat.tipe] || '#fff')

  return (
    <>
      {['jumlah','Meranti','RC','KI'].map((jenis, ji) => {
        const diam      = kat.rows[jenis] || {}
        const isJumlah  = ji === 0
        const rowBg     = isJumlah ? katBg : 'transparent'
        const fw        = isJumlah ? 'font-semibold' : 'font-normal'

        return (
          <tr key={jenis} style={{background: rowBg, borderBottom:'1px solid var(--c-border)'}}>
            {/* Uraian - merge 4 baris */}
            {isJumlah && (
              <td rowSpan={4} className={`px-2 py-1.5 ${bdr} align-middle`}
                style={{background: katBg, verticalAlign:'middle'}}>
                <div className="flex flex-col gap-0.5">
                  <span className="inline-flex items-center gap-1">
                    <span className="text-[9px] px-1.5 py-0.5 rounded text-white font-bold leading-none"
                      style={{background: badge.bg}}>{badge.label}</span>
                    <span className="text-xs font-semibold leading-snug">{kat.label}</span>
                  </span>
                </div>
              </td>
            )}
            {/* Jenis */}
            <td className={`px-2 py-1 text-xs ${bdr} ${fw}`}
              style={{background: isJumlah ? 'rgba(0,0,0,0.04)' : 'transparent'}}>
              {JENIS_LBL_SP[jenis]}
            </td>
            {/* Kelas diameter */}
            {KELAS_SP.map(k => (
              <React.Fragment key={k}>
                <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} ${fw}`}>
                  {fmtSB(diam[k]?.btg)}
                </td>
                <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} ${fw}`}>
                  {fmtSV(diam[k]?.vol)}
                </td>
              </React.Fragment>
            ))}
            {/* Total KB30-KB60 */}
            <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} font-semibold`}
              style={{background:'rgba(255,210,60,0.12)'}}>
              {fmtSBz(diam.total_btg)}
            </td>
            <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} font-semibold`}
              style={{background:'rgba(255,210,60,0.12)'}}>
              {fmtSVz(diam.total_vol)}
            </td>
            {/* Grand Total KBS-KB60 */}
            <td className={`px-1 py-1 text-right text-xs tabular-nums border-b border-r border-[var(--c-border)] ${isJumlah?'font-bold':'font-semibold'}`}
              style={{background:'rgba(46,117,181,0.08)'}}>
              {fmtSBz(diam.grand_btg)}
            </td>
            <td className={`px-1 py-1 text-right text-xs tabular-nums border-b border-r border-[var(--c-border)] ${isJumlah?'font-bold':'font-semibold'}`}
              style={{background:'rgba(46,117,181,0.08)'}}>
              {fmtSVz(diam.grand_vol)}
            </td>
            {/* Total Semua Kelas (termasuk KBK 10-19cm) */}
            <td className={`px-1 py-1 text-right text-xs tabular-nums border-b border-r border-[var(--c-border)] ${isJumlah?'font-bold':'font-semibold'}`}
              style={{background:'rgba(34,160,80,0.10)'}}>
              {fmtSBz(diam.full_btg)}
            </td>
            <td className={`px-1 py-1 text-right text-xs tabular-nums border-b border-[var(--c-border)] ${isJumlah?'font-bold':'font-semibold'}`}
              style={{background:'rgba(34,160,80,0.10)'}}>
              {fmtSVz(diam.full_vol)}
            </td>
          </tr>
        )
      })}
    </>
  )
}

// ── Tabel satu bulan atau total ─────────────────────────────────────────────────
function SipashutSection({ label, kategori, isTotal = false, labelStyle = {} }) {
  return (
    <div className="card overflow-hidden mb-3">
      <div className="px-4 py-2 text-sm font-bold flex items-center gap-2"
        style={{ borderBottom:'1px solid var(--c-border)', ...labelStyle }}>
        {!isTotal && <span className="text-amber-400">◆</span>}
        {label}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs" style={{minWidth:1000}}>
          <SipashutTableHead />
          <tbody>
            {kategori.map((kat, ki) => (
              <SipashutKatRows key={ki} kat={kat} isTotal={isTotal} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Kartu ringkasan angka total per tipe ───────────────────────────────────────
function SipashutGrandCards({ summary }) {
  const META = {
    lhp:       { judul: 'e-LHP (Produksi)',        warna: '#1a6bb5' },
    penjualan: { judul: 'Penjualan (SKSHHK)',      warna: '#b51a1a' },
    bucking:   { judul: 'Bucking (Selisih)',       warna: '#b56a00' },
  }
  return (
    <div className="grid gap-3 mb-3" style={{gridTemplateColumns:'repeat(auto-fit,minmax(240px,1fr))'}}>
      {summary.map(g => {
        const j    = g.rows?.jumlah || {}
        const meta = META[g.tipe] || { judul: g.label, warna: '#444' }
        return (
          <div key={g.tipe} className="card p-3" style={{borderLeft:`4px solid ${meta.warna}`}}>
            <p className="text-xs font-bold" style={{color: meta.warna}}>{meta.judul}</p>
            <p className="text-[10px] text-[var(--c-text2)] mb-2">Semua blok · semua kelas diameter</p>
            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="text-[10px] text-[var(--c-text2)]">Batang</p>
                <p className="text-lg font-bold tabular-nums">{fmtSBz(j.full_btg)}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] text-[var(--c-text2)]">Volume (m³)</p>
                <p className="text-lg font-bold tabular-nums">{fmtSVz(j.full_vol)}</p>
              </div>
            </div>
            <div className="mt-2 pt-2 text-[10px] text-[var(--c-text2)] tabular-nums"
              style={{borderTop:'1px solid var(--c-border)'}}>
              <div className="flex justify-between">
                <span>KBK ≤19 cm (10-19)</span>
                <span>{fmtSBz(j.KBK?.btg)} btg · {fmtSVz(j.KBK?.vol)} m³</span>
              </div>
              <div className="flex justify-between">
                <span>Grand Total KBS-KB60</span>
                <span>{fmtSBz(j.grand_btg)} btg · {fmtSVz(j.grand_vol)} m³</span>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── TabSIPASHUT ─────────────────────────────────────────────────────────────────
export function TabSIPASHUT() {
  const [sub, setSub] = useState('sipashut')
  return (
    <div className="space-y-3">
      <div className="flex gap-1 border-b border-[var(--c-border)]">
        {[
          {id:'sipashut',  label:'SIPASHUT (Produksi & Penjualan)'},
          {id:'pemanenan', label:'Pemanenan (LHC vs LHP)'},
          {id:'realisasipetak', label:'Realisasi per Petak'},
          {id:'pelaporan', label:'Pelaporan per Batang'},
          {id:'luaspetak', label:'Luasan per Petak'},
        ].map(t => (
          <button key={t.id}
            onClick={() => setSub(t.id)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors
              ${sub===t.id
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {sub === 'sipashut'  && <TabSIPASHUTMain />}
      {sub === 'pemanenan' && <TabPemanenan />}
      {sub === 'realisasipetak' && <RealisasiPerPetak />}
      {sub === 'pelaporan' && <SipashutPelaporan />}
      {sub === 'luaspetak' && <LuasanPerPetak />}
    </div>
  )
}

// ── Realisasi Pengukuran & LHP per Petak (matriks bulanan) ──────────────────
const BLN_ABBR = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
function RealisasiPerPetak() {
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [data, setData]   = useState(null)
  const [loading, setLoading] = useState(false)
  const [dl, setDl]       = useState(false)
  const TAHUN_OPT = Array.from({length:7}, (_,i)=>now.getFullYear()-i)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/laporan/realisasi-petak', { params: { tahun } }); setData(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() /* eslint-disable-next-line */ }, [tahun])

  const download = async () => {
    setDl(true)
    try {
      const res = await api.get('/laporan/realisasi-petak/download', { params: { tahun }, responseType:'blob' })
      const url = URL.createObjectURL(res.data); const a = document.createElement('a')
      a.href = url; a.download = `PUHH_Realisasi_Petak_${tahun}.xlsx`; a.click(); URL.revokeObjectURL(url)
    } catch {} finally { setDl(false) }
  }

  // Tiap bulan & tiap ringkasan tampil dua kolom: Btg lalu m3 (sama dgn Excel).
  const Section = ({ title, sec, color }) => {
    const grsKiri = { borderLeft: '2px solid var(--c-border)' }
    const thSub   = { fontSize: 9, fontWeight: 700, letterSpacing: '.02em' }
    const RINGKAS = [
      { key: 'bln_lalu', keyBtg: 'bln_lalu_btg', judul: 'Bln Lalu',    bg: '#fefce8', bgHead: '#fef9c3' },
      { key: 'bln_ini',  keyBtg: 'bln_ini_btg',  judul: 'Bln Ini',     bg: '#f0fdf4', bgHead: '#dcfce7' },
      { key: 'sd',       keyBtg: 'sd_btg',       judul: 's.d Bln Ini', bg: '#f0f9ff', bgHead: '#e0f2fe' },
    ]
    const NKOL = 2 + 12 * 2 + RINGKAS.length * 2

    const selAngka = (btg, vol, bg, tebal) => (
      <>
        <td className="num font-mono" style={{ ...grsKiri, background: bg,
                                               fontWeight: tebal ? 700 : 400 }}>
          {btg ? fmtInt(btg) : '-'}
        </td>
        <td className="num font-mono" style={{ background: bg, fontWeight: tebal ? 700 : 400 }}>
          {vol ? fmtVol(vol) : '-'}
        </td>
      </>
    )

    return (
      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 font-bold text-sm"
          style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)', color }}>
          {title}
        </div>
        <div className="overflow-x-auto">
          <table className="tbl text-xs" style={{ whiteSpace:'nowrap' }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ position:'sticky', left:0, zIndex:2,
                                         background:'var(--c-surface2)' }}>Blok</th>
                <th rowSpan={2} style={{ position:'sticky', left:120, zIndex:2,
                                         background:'var(--c-surface2)', ...grsKiri }}>Petak</th>
                {BLN_ABBR.slice(1).map((b,i)=>(
                  <th key={i} colSpan={2} className="ctr" style={grsKiri}>{b}</th>
                ))}
                {RINGKAS.map(rk => (
                  <th key={rk.key} colSpan={2} className="ctr"
                    style={{ ...grsKiri, background: rk.bgHead }}>{rk.judul}</th>
                ))}
              </tr>
              <tr>
                {BLN_ABBR.slice(1).map((_,i)=>(
                  <React.Fragment key={i}>
                    <th className="num" style={{ ...thSub, ...grsKiri }}>Btg</th>
                    <th className="num" style={thSub}>m³</th>
                  </React.Fragment>
                ))}
                {RINGKAS.map(rk => (
                  <React.Fragment key={rk.key}>
                    <th className="num" style={{ ...thSub, ...grsKiri, background: rk.bgHead }}>Btg</th>
                    <th className="num" style={{ ...thSub, background: rk.bgHead }}>m³</th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {sec.rows.length===0 ? (
                <tr><td colSpan={NKOL} className="text-center py-6"
                  style={{color:'var(--c-text3)'}}>Tidak ada data</td></tr>
              ) : sec.rows.map((p,i)=>(
                <tr key={i}>
                  <td className="text-xs" style={{ position:'sticky', left:0, zIndex:1,
                                                   background:'var(--c-surface)' }}>{p.kode_blok}</td>
                  <td className="font-mono text-xs font-semibold"
                    style={{ position:'sticky', left:120, zIndex:1,
                             background:'var(--c-surface)', ...grsKiri }}>{p.petak}</td>
                  {Array.from({length:12},(_,m)=>(
                    <React.Fragment key={m}>
                      {selAngka(p.batang[m+1], p.bulan[m+1], undefined, false)}
                    </React.Fragment>
                  ))}
                  {RINGKAS.map(rk => (
                    <React.Fragment key={rk.key}>
                      {selAngka(p[rk.keyBtg], p[rk.key], rk.bg, rk.key !== 'bln_lalu')}
                    </React.Fragment>
                  ))}
                </tr>
              ))}
              {sec.rows.length>0 && (
                <tr style={{ background:'#e0f2f1', fontWeight:700 }}>
                  <td style={{ position:'sticky', left:0, zIndex:1, background:'#e0f2f1' }}>TOTAL</td>
                  <td style={{ position:'sticky', left:120, zIndex:1,
                               background:'#e0f2f1', ...grsKiri }}></td>
                  {Array.from({length:12},(_,m)=>(
                    <React.Fragment key={m}>
                      {selAngka(sec.total.batang[m+1], sec.total.bulan[m+1], '#e0f2f1', true)}
                    </React.Fragment>
                  ))}
                  {RINGKAS.map(rk => (
                    <React.Fragment key={rk.key}>
                      {selAngka(sec.total[rk.keyBtg], sec.total[rk.key], '#e0f2f1', true)}
                    </React.Fragment>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Tahun</label>
          <select className="input" value={tahun} onChange={e=>setTahun(e.target.value)}>
            {TAHUN_OPT.map(y=><option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        {data && <div className="text-xs" style={{color:'var(--c-text2)'}}>
          Bulan acuan: <b>{BLN_ABBR[data.bulan_acuan]}</b> (bulan berjalan)
        </div>}
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat
        </button>
        <div className="flex-1" />
        <button className="btn btn-primary btn-sm" onClick={download} disabled={dl || !data}>
          <FileSpreadsheet size={13}/> {dl?'Menyiapkan…':'Download Excel'}
        </button>
      </div>
      {loading ? <div className="card p-8 text-center"><Spinner size={28}/></div>
      : !data ? null : (
        <>
          <Section title={`A1. Realisasi Pengukuran — Ø ≥ 20 cm (m³) — ${data.tahun}`}  sec={data.pengukuran.k20}   color="#0d7a6e" />
          <Section title={`A2. Realisasi Pengukuran — Ø 10-19 cm (m³) — ${data.tahun}`} sec={data.pengukuran.k1019} color="#b45309" />
          <Section title={`B1. Realisasi LHP — Ø ≥ 20 cm (m³) — ${data.tahun}`}          sec={data.lhp.k20}          color="#2563eb" />
          <Section title={`B2. Realisasi LHP — Ø 10-19 cm (m³) — ${data.tahun}`}         sec={data.lhp.k1019}        color="#b45309" />
        </>
      )}
      <p className="text-xs" style={{color:'var(--c-text3)'}}>
        Tabel dipisah kelas diameter: <b>Ø ≥ 20 cm</b> dan <b>Ø 10-19 cm</b>. Baris = petak,
        tiap bulan dua kolom: <b>Btg</b> lalu <b>m³</b>.
        <b> Bln Ini</b> = bulan berjalan, <b>s.d Bln Ini</b> = akumulasi Jan s.d bulan berjalan.
        Sumber: Pengukuran (t_lhc_pengukuran) · LHP (t_lhp_batang).
      </p>
    </div>
  )
}

// ── Luasan per Petak (rencana master vs realisasi + alert) ──────────────────
function LuasanPerPetak() {
  const { hasRole } = useAuth()
  const confirm = useConfirm()
  const canEdit = hasRole('operator')
  const now = new Date()
  const today = now.toISOString().slice(0, 10)

  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [rows, setRows]   = useState([])
  const [nMelebihi, setN] = useState(0)
  const [loading, setLoading] = useState(false)
  const [blokList, setBlokList] = useState([])

  // form realisasi (rencana di-set di Master Data)
  const [fRl, setFRl] = useState({ kode_blok:'', petak:'', tanggal: today, luas_ha:'' })

  const loadRekap = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/sipashut/luas-petak/rekap', { params: { tahun, bulan } })
      setRows(data.rows || []); setN(data.jumlah_melebihi || 0)
    } catch { toast.error('Gagal memuat rekap luas') } finally { setLoading(false) }
  }
  useEffect(() => { loadRekap() }, [tahun, bulan])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const tambahRealisasi = async () => {
    if (!fRl.kode_blok || !fRl.petak) return toast.error('Blok & petak wajib diisi')
    if (!(Number(fRl.luas_ha) > 0)) return toast.error('Luas realisasi harus > 0')
    try {
      await api.post('/laporan/sipashut/luas-petak/realisasi', fRl)
      toast.success('Realisasi ditambahkan'); setFRl({ kode_blok:'', petak:'', tanggal: today, luas_ha:'' }); loadRekap()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const tot = rows.reduce((a, r) => ({
    ren: a.ren + (r.luas_rencana||0), lalu: a.lalu + (r.r_lalu||0),
    ini: a.ini + (r.r_ini||0), sd: a.sd + (r.r_sd||0), sisa: a.sisa + (r.sisa||0),
  }), { ren:0, lalu:0, ini:0, sd:0, sisa:0 })

  const lbl = { fontSize:11, fontWeight:600, color:'var(--c-text2)' }
  const blokOpts = (blokList || []).map(b => b.kode_blok || b)

  return (
    <div className="space-y-4">
      {nMelebihi > 0 && (
        <div className="card p-3 border-l-4 flex items-start gap-2" style={{ borderColor:'#dc2626', background:'rgba(220,38,38,.06)' }}>
          <AlertCircle size={16} className="text-red-600 mt-0.5" />
          <div className="text-xs text-red-700"><b>{nMelebihi} petak melebihi luas rencana</b> - realisasi s.d bulan ini &gt; rencana. Cek baris merah di tabel.</div>
        </div>
      )}

      {/* Input realisasi (luas rencana di-set di Master Data) */}
      {canEdit && (
        <div className="card p-4 space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="font-bold text-sm">Tambah Realisasi Luas</div>
            <span className="text-xs text-[var(--c-text3)]">Luas rencana di-set di <b>Pengaturan → Master Data → Luas Petak</b></span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <div><label style={lbl}>Blok</label>
              <select className="input text-sm" value={fRl.kode_blok} onChange={e => setFRl(s=>({...s,kode_blok:e.target.value}))}>
                <option value="">- Blok -</option>{blokOpts.map(b => <option key={b}>{b}</option>)}
              </select></div>
            <div><label style={lbl}>Petak</label><input className="input text-sm" value={fRl.petak} onChange={e => setFRl(s=>({...s,petak:e.target.value}))} placeholder="Petak" /></div>
            <div><label style={lbl}>Tanggal</label><input type="date" className="input text-sm" value={fRl.tanggal} onChange={e => setFRl(s=>({...s,tanggal:e.target.value}))} /></div>
            <div><label style={lbl}>Luas (ha)</label><input type="number" step="0.0001" className="input text-sm font-mono" value={fRl.luas_ha} onChange={e => setFRl(s=>({...s,luas_ha:e.target.value}))} placeholder="0" /></div>
          </div>
          <div className="flex justify-end"><button className="btn btn-primary btn-sm" onClick={tambahRealisasi}>+ Tambah Realisasi</button></div>
        </div>
      )}

      {/* Rekap */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between flex-wrap gap-2" style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="font-bold text-sm">Rekap Luasan per Petak</span>
          <div className="flex gap-2 items-center">
            <select className="input text-sm" style={{ width:120 }} value={bulan} onChange={e => setBulan(+e.target.value)}>
              {BULAN_NM_SP.slice(1).map((b, i) => <option key={i+1} value={i+1}>{b}</option>)}
            </select>
            <select className="input text-sm" style={{ width:90 }} value={tahun} onChange={e => setTahun(+e.target.value)}>
              {tahunOptions().map(y => <option key={y}>{y}</option>)}
            </select>
            <button className="btn btn-secondary btn-sm" onClick={loadRekap} disabled={loading}><RefreshCw size={13} className={loading?'animate-spin':''} /></button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr>
              <th>Blok</th><th>Petak</th><th className="num">Rencana (ha)</th>
              <th className="num">Real. Bln Lalu</th><th className="num">Real. Bln Ini</th>
              <th className="num">Real. s.d</th><th className="num">Sisa</th><th>Status</th>
            </tr></thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-8 text-[var(--c-text2)]">Belum ada data luasan.</td></tr>
              ) : <>
                {rows.map((r, i) => (
                  <tr key={i} style={r.melebihi ? { background:'#fff5f5' } : undefined}>
                    <td className="text-xs">{r.kode_blok}</td>
                    <td className="text-xs">{r.petak}</td>
                    <td className="num font-mono text-xs">{r.luas_rencana ? fmtVol(r.luas_rencana) : '-'}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.r_lalu)}</td>
                    <td className="num font-mono text-xs font-bold">{fmtVol(r.r_ini)}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.r_sd)}</td>
                    <td className="num font-mono text-xs" style={{ color: r.sisa < 0 ? '#dc2626' : 'var(--c-text)' }}>{r.luas_rencana ? fmtVol(r.sisa) : '-'}</td>
                    <td>{r.melebihi
                      ? <span className="badge" style={{ background:'#fee2e2', color:'#b91c1c' }}>Melebihi Rencana</span>
                      : (r.luas_rencana ? <span className="badge" style={{ background:'#dcfce7', color:'#15803d' }}>Dalam Rencana</span>
                          : <span className="badge" style={{ background:'#f1f5f9', color:'#64748b' }}>Rencana belum di-set</span>)}</td>
                  </tr>
                ))}
                <tr className="font-bold" style={{ background:'var(--c-surface2)' }}>
                  <td colSpan={2} className="text-xs">TOTAL</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.ren)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.lalu)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.ini)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.sd)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.sisa)}</td>
                  <td></td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── Pelaporan per Batang (sudah/belum) + rekap per petak ────────────────────
function SipashutPelaporan() {
  const { hasRole } = useAuth()
  const confirm = useConfirm()
  const canEdit = hasRole('operator')
  const now = new Date()
  const today = now.toISOString().slice(0, 10)

  const [teks, setTeks]       = useState('')
  const [hasil, setHasil]     = useState(null)
  const [resolving, setResolving] = useState(false)
  const [tanggal, setTanggal] = useState(today)
  const [ket, setKet]         = useState('')
  const [saving, setSaving]   = useState(false)

  const [list, setList]       = useState([])
  const [totVol, setTotVol]   = useState(0)
  const [fq, setFq]           = useState('')
  const [loading, setLoading] = useState(false)

  const [tahun, setTahun]     = useState(now.getFullYear())
  const [bulan, setBulan]     = useState(now.getMonth() + 1)
  const [rekap, setRekap]     = useState([])

  const loadList = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/sipashut/lapor', { params: { q: fq } })
      setList(data.data || []); setTotVol(data.total_volume || 0)
    } catch { toast.error('Gagal memuat daftar') } finally { setLoading(false) }
  }
  const loadRekap = async () => {
    try {
      const { data } = await api.get('/laporan/sipashut/rekap-petak', { params: { tahun, bulan } })
      setRekap(data.rows || [])
    } catch {}
  }
  useEffect(() => { loadList() }, [])
  useEffect(() => { loadRekap() }, [tahun, bulan])

  const parseIds = () => teks.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)

  const generate = async () => {
    const ids = parseIds()
    if (!ids.length) return toast.error('Masukkan minimal 1 ID batang / barcode')
    setResolving(true)
    try {
      const { data } = await api.post('/laporan/sipashut/lapor/resolve', { ids })
      setHasil(data.data || [])
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memproses') }
    finally { setResolving(false) }
  }

  const belum = (hasil || []).filter(r => r.found && r.status === 'belum')

  const lapor = async () => {
    if (!belum.length) return toast.error('Tidak ada batang "belum" untuk dilaporkan')
    setSaving(true)
    try {
      const { data } = await api.post('/laporan/sipashut/lapor',
        { ids: belum.map(r => r.id_kayu), tanggal_lapor: tanggal, keterangan: ket })
      toast.success(`${data.tersimpan} batang ditandai sudah dilaporkan`)
      setTeks(''); setHasil(null); setKet(''); loadList(); loadRekap()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const batal = async (r) => {
    if (!(await confirm({ title:'Batalkan Pelaporan', message:`Batalkan pelaporan batang ${r.id_kayu}?`, confirmText:'Ya', danger:true }))) return
    try { await api.delete(`/laporan/sipashut/lapor/${encodeURIComponent(r.id_kayu)}`); loadList(); loadRekap() } catch {}
  }

  const Badge = ({ s }) => s === 'sudah'
    ? <span className="badge" style={{ background:'#dcfce7', color:'#15803d' }}>Sudah Dilaporkan</span>
    : s === 'belum'
      ? <span className="badge" style={{ background:'#fef3c7', color:'#b45309' }}>Belum Dilaporkan</span>
      : <span className="badge" style={{ background:'#fee2e2', color:'#b91c1c' }}>Tidak Ditemukan</span>

  const totR = rekap.reduce((a, r) => ({
    bl: a.bl + r.btg_lalu, vbl: a.vbl + r.vol_lalu,
    bi: a.bi + r.btg_ini,  vbi: a.vbi + r.vol_ini,
    bs: a.bs + r.btg_sd,   vbs: a.vbs + r.vol_sd,
  }), { bl:0, vbl:0, bi:0, vbi:0, bs:0, vbs:0 })

  return (
    <div className="space-y-4">
      {/* Input generate */}
      {canEdit && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <ClipboardList size={16} className="text-amber-500" />
            <span className="font-bold text-sm">Pelaporan Sipashut - Input ID Batang / ID Barcode</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <textarea className="input font-mono" rows={3} value={teks} onChange={e => setTeks(e.target.value)}
                placeholder="Tempel / scan ID batang atau ID barcode - pisahkan spasi, koma, atau baris baru…" />
            </div>
            <div className="flex flex-col justify-start">
              <button className="btn btn-secondary btn-sm" onClick={generate} disabled={resolving}>
                {resolving ? <RefreshCw size={13} className="animate-spin" /> : <>Generate</>}
              </button>
              {hasil && <div className="text-xs mt-2 text-[var(--c-text2)]">{hasil.length} baris · <b className="text-amber-600">{belum.length} belum</b></div>}
            </div>
          </div>

          {hasil && hasil.length > 0 && (
            <>
              <div className="overflow-x-auto rounded-lg border border-[var(--c-border)]">
                <table className="tbl">
                  <thead><tr><th>ID Batang</th><th>ID Barcode</th><th>Jenis</th><th>Blok/Petak</th><th className="num">Vol (m³)</th><th>Status</th></tr></thead>
                  <tbody>
                    {hasil.map((r, i) => (
                      <tr key={i}>
                        <td className="font-mono text-xs">{r.id_kayu || r.input}</td>
                        <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                        <td className="text-xs">{r.jenis || '-'}</td>
                        <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                        <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                        <td><Badge s={r.found ? r.status : null} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div><label className="text-xs text-[var(--c-text2)] block mb-1">Tanggal Lapor</label>
                  <input type="date" className="input text-sm" value={tanggal} onChange={e => setTanggal(e.target.value)} /></div>
                <div className="flex-1 min-w-[180px]"><label className="text-xs text-[var(--c-text2)] block mb-1">Keterangan</label>
                  <input className="input text-sm" value={ket} onChange={e => setKet(e.target.value)} placeholder="Opsional…" /></div>
                <button className="btn btn-primary btn-sm" onClick={lapor} disabled={saving || !belum.length}>
                  {saving ? <RefreshCw size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} Tandai Sudah Dilaporkan ({belum.length})
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Rekap per petak */}
      <div className="card p-4">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <span className="font-bold text-sm">Rekapitulasi per Petak <span className="text-xs font-normal text-[var(--c-text2)]">· yang sudah dilaporkan</span></span>
          <div className="flex gap-2 items-center">
            <select className="input text-sm" style={{ width:130 }} value={bulan} onChange={e => setBulan(+e.target.value)}>
              {BULAN_NM_SP.slice(1).map((b, i) => <option key={i+1} value={i+1}>{b}</option>)}
            </select>
            <select className="input text-sm" style={{ width:90 }} value={tahun} onChange={e => setTahun(+e.target.value)}>
              {tahunOptions().map(y => <option key={y}>{y}</option>)}
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th rowSpan={2}>Blok</th><th rowSpan={2}>Petak</th>
                <th colSpan={2} className="ctr">Bulan Lalu</th>
                <th colSpan={2} className="ctr">Bulan Ini ({BULAN_NM_SP[bulan]})</th>
                <th colSpan={2} className="ctr">s.d Bulan Ini</th>
              </tr>
              <tr>
                <th className="num">Btg</th><th className="num">Vol</th>
                <th className="num">Btg</th><th className="num">Vol</th>
                <th className="num">Btg</th><th className="num">Vol</th>
              </tr>
            </thead>
            <tbody>
              {rekap.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-8 text-[var(--c-text2)]">Belum ada batang dilaporkan.</td></tr>
              ) : <>
                {rekap.map((r, i) => (
                  <tr key={i}>
                    <td className="text-xs">{r.kode_blok}</td>
                    <td className="text-xs">{r.petak}</td>
                    <td className="num font-mono text-xs">{fmtInt(r.btg_lalu)}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.vol_lalu)}</td>
                    <td className="num font-mono text-xs font-bold">{fmtInt(r.btg_ini)}</td>
                    <td className="num font-mono text-xs font-bold">{fmtVol(r.vol_ini)}</td>
                    <td className="num font-mono text-xs">{fmtInt(r.btg_sd)}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.vol_sd)}</td>
                  </tr>
                ))}
                <tr className="font-bold" style={{ background:'var(--c-surface2)' }}>
                  <td colSpan={2} className="text-xs">TOTAL</td>
                  <td className="num font-mono text-xs">{fmtInt(totR.bl)}</td><td className="num font-mono text-xs">{fmtVol(totR.vbl)}</td>
                  <td className="num font-mono text-xs">{fmtInt(totR.bi)}</td><td className="num font-mono text-xs">{fmtVol(totR.vbi)}</td>
                  <td className="num font-mono text-xs">{fmtInt(totR.bs)}</td><td className="num font-mono text-xs">{fmtVol(totR.vbs)}</td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daftar sudah dilaporkan */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between flex-wrap gap-2" style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="font-bold text-sm">Batang Sudah Dilaporkan <span className="text-xs font-normal text-[var(--c-text2)]">· {list.length} batang · {fmtVol(totVol)} m³</span></span>
          <div className="flex gap-2 items-center">
            <input className="input text-sm" style={{ width:170 }} placeholder="Cari ID/jenis…" value={fq}
              onChange={e => setFq(e.target.value)} onKeyDown={e => e.key==='Enter' && loadList()} />
            <button className="btn btn-secondary btn-sm" onClick={loadList} disabled={loading}><RefreshCw size={13} className={loading?'animate-spin':''} /></button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>ID Batang</th><th>ID Barcode</th><th>Jenis</th><th>Blok/Petak</th><th className="num">Vol (m³)</th><th>Tgl Lapor</th><th>Ket.</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {list.length === 0 ? (
                <tr><td colSpan={canEdit?8:7} className="text-center py-8 text-[var(--c-text2)]">Belum ada batang dilaporkan.</td></tr>
              ) : list.map(r => (
                <tr key={r.id}>
                  <td className="font-mono text-xs">{r.id_kayu}</td>
                  <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                  <td className="text-xs">{r.jenis || '-'}</td>
                  <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                  <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_lapor)}</td>
                  <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                  {canEdit && <td><button className="btn btn-secondary btn-sm px-2" onClick={() => batal(r)}><Trash2 size={13} /></button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
function TabSIPASHUTMain() {
  const now   = new Date()
  const [tahun,     setTahun]     = useState(now.getFullYear())
  const [bulan,     setBulan]     = useState(now.getMonth() + 1)
  const [data,      setData]      = useState(null)
  const [loading,   setLoading]   = useState(false)
  const [dlLoading, setDlLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    setData(null)
    try {
      const { data: d } = await api.get('/laporan/sipashut', { params: { tahun, bulan } })
      setData(d)
    } catch { toast.error('Gagal memuat data SIPASHUT') }
    finally  { setLoading(false) }
  }

  const download = async () => {
    setDlLoading(true)
    try {
      const resp = await api.get('/laporan/sipashut/download',
        { params: { tahun, bulan }, responseType: 'blob' })
      const url  = URL.createObjectURL(resp.data)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `PUHH_SIPASHUT_${tahun}_sd_${BULAN_NM_SP[bulan]}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal download SIPASHUT') }
    finally  { setDlLoading(false) }
  }

  const hasAnyData = data && (data.bulan?.length > 0 || data.total?.kategori?.length > 0)

  return (
    <div className="space-y-4">
      {/* ── Filter - sama seperti LMKB ── */}
      <div className="card p-3 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">Tahun</label>
          <input type="number" className="input w-24" value={tahun}
            onChange={e => setTahun(Number(e.target.value))} min={2020} max={2099}/>
        </div>
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">s.d Bulan</label>
          <select className="input w-36" value={bulan}
            onChange={e => setBulan(Number(e.target.value))}>
            {BULAN_NM_SP.slice(1).map((nm, i) => (
              <option key={i+1} value={i+1}>{nm}</option>
            ))}
          </select>
        </div>
        <button onClick={load} disabled={loading} className="btn btn-primary btn-sm">
          {loading ? <><Spinner size={13}/> Memuat…</> : <><RefreshCw size={13}/> Tampilkan</>}
        </button>
        {hasAnyData && (
          <button onClick={download} disabled={dlLoading} className="btn btn-secondary btn-sm ml-auto">
            {dlLoading
              ? <><Spinner size={13}/> Mengunduh…</>
              : <><FileSpreadsheet size={13}/> Download Excel</>}
          </button>
        )}
      </div>

      {/* ── Loading ── */}
      {loading && <div className="card p-10 flex justify-center"><Spinner size={28}/></div>}

      {/* ── Hasil ── */}
      {!loading && data && (
        <div>
          {/* Judul laporan */}
          <div className="card mb-3 px-5 py-3"
            style={{background:'var(--c-surface2)', borderLeft:'4px solid var(--c-primary)'}}>
            <p className="font-bold text-base tracking-wide">
              LAPORAN SIPASHUT - PRODUKSI &amp; PENJUALAN KAYU BULAT
            </p>
            <p className="text-xs text-[var(--c-text2)] mt-0.5">
              PT. ITCI Kartika Utama &nbsp;·&nbsp; Tahun {data.tahun}
              &nbsp;s.d&nbsp; <span className="font-semibold text-amber-400">{data.bulan_akhir_label}</span>
            </p>
          </div>

          {/* Tidak ada data */}
          {!hasAnyData && (
            <EmptyState msg={`Tidak ada data produksi / penjualan untuk periode ini`}/>
          )}

          {/* Per-bulan sections */}
          {(data.bulan || []).map(bul => (
            <SipashutSection
              key={bul.bulan}
              label={`${bul.label} ${data.tahun}`}
              kategori={bul.kategori}
              labelStyle={{background:'var(--c-surface2)', color:'var(--c-text)'}}
            />
          ))}

          {/* Total Keseluruhan (rincian per blok) */}
          {data.total?.kategori?.length > 0 && (
            <SipashutSection
              label={data.total.label}
              kategori={data.total.kategori}
              isTotal={true}
              labelStyle={{background:'#1e3a5f', color:'#fff'}}
            />
          )}

          {/* Ringkasan: SATU baris per tipe, semua blok digabung */}
          {data.total?.grand_summary?.length > 0 && (
            <>
              <SipashutSection
                label={`RINGKASAN TOTAL — SEMUA BLOK DIGABUNG (s.d ${data.bulan_akhir_label} ${data.tahun})`}
                kategori={data.total.grand_summary}
                isTotal={true}
                labelStyle={{background:'#14532d', color:'#fff'}}
              />
              <SipashutGrandCards summary={data.total.grand_summary} />
            </>
          )}
        </div>
      )}

      {/* ── Belum dimuat ── */}
      {!loading && !data && (
        <div className="card p-10">
          <EmptyState msg="Pilih Tahun dan s.d Bulan, lalu klik Tampilkan"/>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB PEMANENAN - LHC vs LHP per blok/petak/jenis
// ════════════════════════════════════════════════════════
function TabPemanenan() {
  const now = new Date()
  const BULAN_PMN = ['','Januari','Februari','Maret','April','Mei','Juni',
                     'Juli','Agustus','September','Oktober','November','Desember']
  const [tahun,     setTahun]     = useState(now.getFullYear())
  const [bulan,     setBulan]     = useState(0)
  const [data,      setData]      = useState(null)
  const [loading,   setLoading]   = useState(false)
  const [dlLoading, setDlLoading] = useState(false)

  const buildParams = () => {
    const p = { tahun }
    if (bulan) p.bulan = bulan
    return p
  }

  const load = async () => {
    setLoading(true); setData(null)
    try {
      const { data: d } = await api.get('/laporan/pemanenan', { params: buildParams() })
      setData(d)
    } catch { toast.error('Gagal memuat data Pemanenan') }
    finally  { setLoading(false) }
  }

  const download = async () => {
    setDlLoading(true)
    try {
      const resp = await api.get('/laporan/pemanenan/download',
        { params: buildParams(), responseType: 'blob' })
      const url = URL.createObjectURL(resp.data)
      const a   = document.createElement('a')
      a.href     = url
      const suf = bulan ? `_${BULAN_PMN[bulan]}` : ''
      a.download = `PUHH_Laporan_Pemanenan_${tahun}${suf}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal download Pemanenan') }
    finally  { setDlLoading(false) }
  }

  const pct = v => v == null ? '-' : `${Number(v).toFixed(2)}%`
  const fmtTglRange = (a, b) => {
    if (!a && !b) return '-'
    const f = s => s ? s.split('-').reverse().join('-') : ''
    const fa = f(a), fb = f(b)
    return fa === fb ? fa : `${fa} s.d ${fb}`
  }
  const hasRows = data?.rows?.length > 0

  return (
    <div className="space-y-4">
      <div className="card p-3 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">Tahun</label>
          <input type="number" className="input w-24" value={tahun}
            onChange={e => setTahun(Number(e.target.value))} min={2020} max={2099}/>
        </div>
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">Bulan</label>
          <select className="input w-36" value={bulan}
            onChange={e => setBulan(Number(e.target.value))}>
            <option value={0}>Semua Bulan</option>
            {BULAN_PMN.slice(1).map((nm, i) => (
              <option key={i+1} value={i+1}>{nm}</option>
            ))}
          </select>
        </div>
        <button onClick={load} disabled={loading} className="btn btn-primary btn-sm">
          {loading ? <><Spinner size={13}/> Memuat…</> : <><RefreshCw size={13}/> Tampilkan</>}
        </button>
        {hasRows && (
          <button onClick={download} disabled={dlLoading} className="btn btn-secondary btn-sm ml-auto">
            {dlLoading ? <><Spinner size={13}/> Mengunduh…</> : <><FileSpreadsheet size={13}/> Download Excel</>}
          </button>
        )}
      </div>

      {loading && <div className="card p-10 flex justify-center"><Spinner size={28}/></div>}

      {!loading && data && (
        <>
          <div className="card mb-3 px-5 py-3"
            style={{background:'var(--c-surface2)', borderLeft:'4px solid var(--c-primary)'}}>
            <p className="font-bold text-base tracking-wide">LAPORAN PEMANENAN - LHC vs LHP</p>
            <p className="text-xs text-[var(--c-text2)] mt-0.5">
              PT. ITCI Kartika Utama &nbsp;·&nbsp; Tahun <span className="font-semibold text-amber-400">{data.tahun || 'Semua'}</span>
            </p>
          </div>

          {!hasRows && <EmptyState msg="Tidak ada data pemanenan untuk periode ini"/>}

          {hasRows && (
            <div className="card overflow-x-auto">
              <table className="tbl w-full text-xs">
                <thead>
                  <tr>
                    <th>No</th>
                    <th>ID Barcode</th>
                    <th>Kode Blok</th>
                    <th>Nama Blok</th>
                    <th>Petak</th>
                    <th>No Pohon</th>
                    <th>Jenis</th>
                    <th>Kelompok</th>
                    <th className="text-right">Ø (cm)</th>
                    <th className="text-right">T (m)</th>
                    <th className="text-right">LHC Vol (m³)</th>
                    <th className="text-right">LHP Batang</th>
                    <th className="text-right">LHP Vol (m³)</th>
                    <th>Tanggal LHP</th>
                    <th className="text-right">% Vol</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={i}>
                      <td>{i+1}</td>
                      <td className="font-mono text-[10px]">{r.id_barcode}</td>
                      <td>{r.kode_blok}</td>
                      <td>{r.nama_blok}</td>
                      <td>{r.id_petak}</td>
                      <td>{r.no_pohon}</td>
                      <td>{r.jenis}</td>
                      <td>{r.kelompok_jenis}</td>
                      <td className="num">{fmtAngka(r.diameter_cm, 1)}</td>
                      <td className="num">{fmtAngka(r.tinggi_m, 1)}</td>
                      <td className="num">{fmtVol(r.lhc_vol)}</td>
                      <td className="num">{fmtInt(r.lhp_batang)}</td>
                      <td className="num">{fmtVol(r.lhp_vol)}</td>
                      <td>{fmtTglRange(r.tgl_lhp_min, r.tgl_lhp_max)}</td>
                      <td className="num">{pct(r.persen_vol)}</td>
                    </tr>
                  ))}
                  {data.grand && (
                    <tr style={{background:'#1E3A5F', color:'#fff', fontWeight:700}}>
                      <td colSpan={11} className="text-center">GRAND TOTAL LHP</td>
                      <td className="num">{fmtInt(data.grand.lhp_batang)}</td>
                      <td className="num">{fmtVol(data.grand.lhp_vol)}</td>
                      <td colSpan={2}></td>
                    </tr>
                  )}
                  {(data.unmatched || []).length > 0 && (
                    <>
                      <tr style={{background:'#FFF4CE', fontWeight:600}}>
                        <td colSpan={15} style={{color:'#996600'}}>
                          LHP Tanpa Match LHC ({data.unmatched.length} barcode)
                        </td>
                      </tr>
                      {data.unmatched.map((u, i) => (
                        <tr key={`u-${i}`} style={{background:'#FFF4CE'}}>
                          <td>{i+1}</td>
                          <td className="font-mono text-[10px]">{u.id_barcode}</td>
                          <td colSpan={9}></td>
                          <td className="num">{fmtInt(u.lhp_batang)}</td>
                          <td className="num">{fmtVol(u.lhp_vol)}</td>
                          <td>{fmtTglRange(u.tgl_lhp_min, u.tgl_lhp_max)}</td>
                          <td></td>
                        </tr>
                      ))}
                    </>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {!loading && !data && (
        <div className="card p-10">
          <EmptyState msg="Pilih Tahun lalu klik Tampilkan"/>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB STAPEL METER - Laporan Non-Batang
// ════════════════════════════════════════════════════════

/**
 * SIPASHUT - produksi & penjualan kayu bulat, termasuk sub-tab Realisasi/Luasan per Petak,
 * Pelaporan per Batang, dan Pemanenan (wajib pemerintah).
 */
import React, { useState, useEffect, type ReactNode } from 'react'
import { ClipboardList, RefreshCw, Trash2, AlertCircle, CheckCircle2, Pencil, X } from 'lucide-react'
import api, { tampilGalat } from '../../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtInt, fmtTgl, fmtAngka, tglLokal, tglInput } from '../../utils/fmt'
import Spinner, { EmptyState } from '../../components/Spinner'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { tahunOptions } from '../../utils/tahun'
import TombolPratinjau from '../../components/TombolPratinjau'

import type { Rec } from '../../types/data'
const BULAN_NM_SP = ['','Januari','Februari','Maret','April','Mei','Juni',
                     'Juli','Agustus','September','Oktober','November','Desember']
const KELAS_SP     = ['KBK','KBS','KB30','KB40','KB50','KB60']
const JENIS_LBL_SP: Record<string, string> = { jumlah:'Jumlah', Meranti:'Meranti', RC:'Rimba Campuran', KI:'Kayu Indah' }
function n0(v: any) { return Number(v || 0) }
// Sipashut meniru formulir resmi: sel nol dibiarkan KOSONG, bukan '0'.
// Varian ...z dipakai pada baris jumlah, di mana nol tetap harus terbaca.
function fmtSB(v: any)  { const n = n0(v); return n === 0 ? '' : fmtInt(n) }
function fmtSV(v: any)  { const n = n0(v); return n === 0 ? '' : fmtVol(n) }
function fmtSBz(v: any) { return fmtInt(n0(v)) }
function fmtSVz(v: any) { return fmtVol(n0(v)) }

// ── Shared table header untuk SIPASHUT ─────────────────────────────────────────
function SipashutTableHead() {
  const bdr = 'border-b border-r border-[var(--c-border)]'
  const th  = `px-1 py-1.5 text-center text-[11px] font-semibold ${bdr}`
  const thG = `px-1 py-1.5 text-center text-[11px] font-semibold border-b border-[var(--c-border)]`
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
function SipashutKatRows({ kat, isTotal }: { kat: Rec; isTotal?: boolean }) {
  const TIPE_BG: Record<string, string> = {
    // token tema: di tema gelap jadi rona tipis (dulu sel terang + teks terang tak terbaca)
    lhp:       'var(--t-biru-bg2)',
    penjualan: 'var(--t-merah-bg)',
    bucking:   'var(--t-oranye-bg2)',
  }
  const TIPE_BADGE: Record<string, Rec> = {
    lhp:       { bg:'#1a6bb5', label:'LHP' },
    penjualan: { bg:'#b51a1a', label:'PENJ' },
    bucking:   { bg:'#b56a00', label:'BUCK' },
  }
  const bdr = 'border-b border-r border-[var(--c-border)]'

  const badge = TIPE_BADGE[kat.tipe] || { bg:'#444', label:kat.tipe }
  const katBg = isTotal ? 'var(--t-oranye-bg)' : (TIPE_BG[kat.tipe] || 'var(--c-surface)')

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
                    <span className="text-[11px] px-1.5 py-0.5 rounded text-white font-bold leading-none"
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
function SipashutSection({ label, kategori, isTotal = false, labelStyle = {} }: { label: ReactNode; kategori: Rec[]; isTotal?: boolean; labelStyle?: Rec }) {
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
            {kategori.map((kat: Rec, ki: number) => (
              <SipashutKatRows key={ki} kat={kat} isTotal={isTotal} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Kartu ringkasan angka total per tipe ───────────────────────────────────────
function SipashutGrandCards({ summary }: { summary: Rec }) {
  const META: Record<string, Rec> = {
    lhp:       { judul: 'e-LHP (Produksi)',        warna: '#1a6bb5' },
    penjualan: { judul: 'Penjualan (SKSHHK)',      warna: '#b51a1a' },
    bucking:   { judul: 'Bucking (Selisih)',       warna: '#b56a00' },
  }
  return (
    <div className="grid gap-3 mb-3" style={{gridTemplateColumns:'repeat(auto-fit,minmax(240px,1fr))'}}>
      {summary.map((g: Rec) => {
        const j    = g.rows?.jumlah || {}
        const meta = META[g.tipe] || { judul: g.label, warna: '#444' }
        return (
          <div key={g.tipe} className="card p-3" style={{borderLeft:`4px solid ${meta.warna}`}}>
            <p className="text-xs font-bold" style={{color: meta.warna}}>{meta.judul}</p>
            <p className="text-[11px] text-[var(--c-text2)] mb-2">Semua blok · semua kelas diameter</p>
            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="text-[11px] text-[var(--c-text2)]">Batang</p>
                <p className="text-lg font-bold tabular-nums">{fmtSBz(j.full_btg)}</p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-[var(--c-text2)]">Volume (m³)</p>
                <p className="text-lg font-bold tabular-nums">{fmtSVz(j.full_vol)}</p>
              </div>
            </div>
            <div className="mt-2 pt-2 text-[11px] text-[var(--c-text2)] tabular-nums"
              style={{borderTop:'1px solid var(--c-border)'}}>
              <div className="flex justify-between">
                <span>KBK ≤19 cm (10-19)</span>
                <span>{fmtSBz(j.KBK?.btg)} batang · {fmtSVz(j.KBK?.vol)} m³</span>
              </div>
              <div className="flex justify-between">
                <span>Grand Total KBS-KB60</span>
                <span>{fmtSBz(j.grand_btg)} batang · {fmtSVz(j.grand_vol)} m³</span>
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
  const [data, setData]   = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)
  const TAHUN_OPT = Array.from({length:7}, (_,i)=>now.getFullYear()-i)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/laporan/realisasi-petak', { params: { tahun } }); setData(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load()   }, [tahun]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini


  // Tiap bulan & tiap ringkasan tampil dua kolom: Btg lalu m3 (sama dgn Excel).
  const Section = ({ title, sec, color }: { title: ReactNode; sec: Rec; color: string }) => {
    const grsKiri = { borderLeft: '2px solid var(--c-border)' }
    const thSub   = { fontSize: 11, fontWeight: 700, letterSpacing: '.02em' }
    const RINGKAS = [
      { key: 'bln_lalu', keyBtg: 'bln_lalu_btg', judul: 'Bln Lalu',    bg: 'var(--t-kuning-bg2)', bgHead: 'var(--t-kuning-bg)' },
      { key: 'bln_ini',  keyBtg: 'bln_ini_btg',  judul: 'Bln Ini',     bg: 'var(--t-hijau-bg)', bgHead: 'var(--t-hijau-bg2)' },
      { key: 'sd',       keyBtg: 'sd_btg',       judul: 's.d Bln Ini', bg: 'var(--t-sky-bg)', bgHead: 'var(--t-sky-bg2)' },
    ]
    const NKOL = 2 + 12 * 2 + RINGKAS.length * 2

    const selAngka = (btg: any, vol: any, bg: any, tebal: any) => (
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
                  style={{color:'var(--c-text3)'}}>Belum ada data</td></tr>
              ) : sec.rows.map((p: Rec,i: number)=>(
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
                <tr style={{ background:'var(--t-teal-bg)', fontWeight:700 }}>
                  <td style={{ position:'sticky', left:0, zIndex:1, background:'var(--t-teal-bg)' }}>TOTAL</td>
                  <td style={{ position:'sticky', left:120, zIndex:1,
                               background:'var(--t-teal-bg)', ...grsKiri }}></td>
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
      <div className="bf p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Tahun</label>
          <select className="input" value={tahun} onChange={e=>setTahun(Number(e.target.value))}>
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
        <TombolPratinjau disabled={!data}
          target={() => `/api/laporan/realisasi-petak/download?tahun=${tahun}`}/>
      </div>
      {loading ? <div className="card p-8 text-center"><Spinner size={28}/></div>
      : !data ? null : (
        <>
          <Section title={`A1. Realisasi Pengukuran — Ø ≥ 20 cm (m³) — ${data.tahun}`}  sec={data.pengukuran.k20}   color="var(--t-grafik-teal)" />
          <Section title={`A2. Realisasi Pengukuran — Ø 10-19 cm (m³) — ${data.tahun}`} sec={data.pengukuran.k1019} color="var(--t-oranye-tx2)" />
          <Section title={`B1. Realisasi LHP — Ø ≥ 20 cm (m³) — ${data.tahun}`}          sec={data.lhp.k20}          color="var(--c-blue)" />
          <Section title={`B2. Realisasi LHP — Ø 10-19 cm (m³) — ${data.tahun}`}         sec={data.lhp.k1019}        color="var(--t-oranye-tx2)" />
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

// ── Ubah / hapus massal (salah input tanggal dsb.) ───────────────────────────
/** Bilah tindakan untuk baris terpilih. Hanya tampil bila pengguna punya izin `sipashut_massal`
 *  (superadmin selalu). `jalur` = endpoint POST …/massal, `kunciTgl` = nama isian tanggal di endpoint itu. */
function AksiMassal({ ids, jalur, kunciTgl, satuan, onSelesai, onBersihkan }: {
  ids: (string | number)[]; jalur: string; kunciTgl: string; satuan: string
  onSelesai: () => void; onBersihkan: () => void
}) {
  const { can } = useAuth()
  const confirm = useConfirm()
  const [tgl, setTgl] = useState('')
  const [sibuk, setSibuk] = useState(false)
  if (!can('sipashut_massal') || ids.length === 0) return null
  const kirim = async (aksi: 'ubah' | 'hapus') => {
    if (aksi === 'ubah' && !tgl) return toast.error('Pilih tanggal baru dulu')
    const ok = await confirm(aksi === 'hapus'
      ? { title: 'Hapus massal', message: `Hapus ${ids.length} ${satuan} terpilih? Tindakan ini tidak bisa dibatalkan.`, confirmText: 'Hapus', variant: 'danger' }
      : { title: 'Ubah tanggal massal', message: `Ubah tanggal ${ids.length} ${satuan} terpilih menjadi ${fmtTgl(tgl)}?`, confirmText: 'Ubah' })
    if (!ok) return
    setSibuk(true)
    try {
      const { data } = await api.post(jalur, { aksi, ids, [kunciTgl]: aksi === 'ubah' ? tgl : undefined })
      if (data?.ok) toast.success(`${data.jumlah} ${satuan} ${aksi === 'hapus' ? 'dihapus' : 'diubah'}`)
      setTgl(''); onBersihkan(); onSelesai()
    } catch (e) { tampilGalat(e, 'Gagal memproses') } finally { setSibuk(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs" style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--t-kuning-bg3)' }}>
      <b>{ids.length} {satuan} dipilih</b>
      <label className="flex items-center gap-1">Tanggal baru
        <input type="date" className="input text-xs" style={{ width: 150 }} value={tgl} onChange={e => setTgl(e.target.value)} /></label>
      <button className="btn btn-secondary btn-sm" disabled={sibuk || !tgl} onClick={() => kirim('ubah')}><Pencil size={13} /> Ubah tanggal</button>
      <button className="btn btn-secondary btn-sm" disabled={sibuk} onClick={() => kirim('hapus')} style={{ color: 'var(--c-danger)' }}><Trash2 size={13} /> Hapus</button>
      <button className="btn btn-secondary btn-sm" disabled={sibuk} onClick={onBersihkan}><X size={13} /> Batal pilih</button>
    </div>
  )
}

/** Kotak centang pilih semua / satu baris (kunci baris di `pilih`). */
function usePilihan<K>() {
  const [pilih, setPilih] = useState<K[]>([])
  const ada = (k: K) => pilih.includes(k)
  const balik = (k: K) => setPilih(p => p.includes(k) ? p.filter(x => x !== k) : [...p, k])
  const semua = (ks: K[]) => setPilih(p => ks.length > 0 && ks.every(k => p.includes(k)) ? [] : ks)
  return { pilih, ada, balik, semua, bersihkan: () => setPilih([]) }
}

// ── Luasan per Petak (rencana master vs realisasi + alert) ──────────────────
function LuasanPerPetak() {
  const { hasRole } = useAuth()
  const canEdit = hasRole('operator')
  const now = new Date()
  const today = tglLokal(now)

  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [rows, setRows]   = useState<Rec[]>([])
  const [nMelebihi, setN] = useState(0)
  const [loading, setLoading] = useState(false)
  // petak baku = Master Data → Luas Petak (blok → daftar petak), supaya kode petak tidak salah ketik
  const [masterPetak, setMasterPetak] = useState<Rec[]>([])
  const [realList, setRealList] = useState<Rec[]>([])
  const pilihan = usePilihan<number>()
  const confirm = useConfirm()

  // form realisasi (rencana di-set di Master Data); `id` terisi = mode ubah
  const kosong = { id: 0, kode_blok:'', petak:'', tanggal: today, luas_ha:'', keterangan:'' }
  const [fRl, setFRl] = useState(kosong)

  const loadRekap = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/sipashut/luas-petak/rekap', { params: { tahun, bulan } })
      setRows(data.rows || []); setN(data.jumlah_melebihi || 0)
    } catch { toast.error('Gagal memuat rekap luas') } finally { setLoading(false) }
  }
  useEffect(() => { loadRekap() }, [tahun, bulan]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini
  useEffect(() => { api.get('/master/luas-petak').then(r => setMasterPetak(r.data || [])).catch(() => {}) }, [])
  const loadReal = () => api.get('/laporan/sipashut/luas-petak/realisasi').then(r => setRealList(r.data.data || [])).catch(() => {})
  useEffect(() => { loadReal() }, [])
  const muatSemua = () => { loadRekap(); loadReal() }

  const simpanRealisasi = async () => {
    if (!fRl.kode_blok || !fRl.petak) return toast.error('Blok & petak wajib dipilih')
    if (!(Number(fRl.luas_ha) > 0)) return toast.error('Luas realisasi harus > 0')
    try {
      if (fRl.id) await api.put(`/laporan/sipashut/luas-petak/realisasi/${fRl.id}`, fRl)
      else await api.post('/laporan/sipashut/luas-petak/realisasi', fRl)
      toast.success(fRl.id ? 'Realisasi diubah' : 'Realisasi ditambahkan'); setFRl(kosong); muatSemua()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
  }
  const ubahRealisasi = (r: Rec) => {
    setFRl({ id: r.id, kode_blok: r.kode_blok, petak: r.petak, tanggal: tglInput(r.tanggal), luas_ha: String(r.luas_ha ?? ''), keterangan: r.keterangan || '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const hapusRealisasi = async (r: Rec) => {
    if (!(await confirm({ title: 'Hapus realisasi', message: `Hapus realisasi ${r.kode_blok} / ${r.petak} tanggal ${fmtTgl(r.tanggal)} (${fmtVol(r.luas_ha)} ha)?`, confirmText: 'Hapus', variant: 'danger' }))) return
    try { await api.delete(`/laporan/sipashut/luas-petak/realisasi/${r.id}`); toast.success('Realisasi dihapus'); muatSemua() }
    catch (e) { tampilGalat(e, 'Gagal menghapus') }
  }
  const tot = rows.reduce((a, r) => ({
    ren: a.ren + (r.luas_rencana||0), lalu: a.lalu + (r.r_lalu||0),
    ini: a.ini + (r.r_ini||0), sd: a.sd + (r.r_sd||0), sisa: a.sisa + (r.sisa||0),
  }), { ren:0, lalu:0, ini:0, sd:0, sisa:0 })

  const lbl = { fontSize:11, fontWeight:600, color:'var(--c-text2)' }
  const blokOpts = [...new Set(masterPetak.map(m => m.kode_blok as string))]
  const petakOpts = masterPetak.filter(m => m.kode_blok === fRl.kode_blok).map(m => m.petak as string)

  return (
    <div className="space-y-4">
      {nMelebihi > 0 && (
        <div className="card p-3 border-l-4 flex items-start gap-2" style={{ borderColor:'var(--c-danger)', background:'rgba(220,38,38,.06)' }}>
          <AlertCircle size={16} className="text-red-600 mt-0.5" />
          <div className="text-xs text-red-700"><b>{nMelebihi} petak melebihi luas rencana</b> - realisasi s.d bulan ini &gt; rencana. Cek baris merah di tabel.</div>
        </div>
      )}

      {/* Input realisasi (luas rencana di-set di Master Data) */}
      {canEdit && (
        <div className="card p-4 space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="font-bold text-sm">{fRl.id ? 'Ubah Realisasi Luas' : 'Tambah Realisasi Luas'}</div>
            <span className="text-xs text-[var(--c-text3)]">Luas rencana di-set di <b>Pengaturan → Master Data → Luas Petak</b></span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
            <div><label style={lbl} htmlFor="rl-blok">Blok</label>
              <select id="rl-blok" className="input text-sm" value={fRl.kode_blok} onChange={e => setFRl(s=>({...s,kode_blok:e.target.value,petak:''}))}>
                <option value="">— Pilih blok —</option>{blokOpts.map(b => <option key={b}>{b}</option>)}
              </select></div>
            <div><label style={lbl} htmlFor="rl-petak">Petak</label>
              <select id="rl-petak" className="input text-sm" value={fRl.petak} disabled={!fRl.kode_blok} onChange={e => setFRl(s=>({...s,petak:e.target.value}))}>
                <option value="">{fRl.kode_blok ? (petakOpts.length ? '— Pilih petak —' : 'Belum ada petak di master') : 'Pilih blok dulu'}</option>
                {petakOpts.map(p => <option key={p}>{p}</option>)}
              </select></div>
            <div><label style={lbl} htmlFor="rl-tgl">Tanggal</label><input id="rl-tgl" type="date" className="input text-sm" value={fRl.tanggal} onChange={e => setFRl(s=>({...s,tanggal:e.target.value}))} /></div>
            <div><label style={lbl} htmlFor="rl-luas">Luas (ha)</label><input id="rl-luas" type="number" step="0.0001" className="input text-sm font-mono" value={fRl.luas_ha} onChange={e => setFRl(s=>({...s,luas_ha:e.target.value}))} placeholder="0" /></div>
            <div><label style={lbl} htmlFor="rl-ket">Keterangan</label><input id="rl-ket" className="input text-sm" value={fRl.keterangan} onChange={e => setFRl(s=>({...s,keterangan:e.target.value}))} placeholder="Opsional" /></div>
          </div>
          <div className="flex justify-end gap-2">
            {fRl.id > 0 && <button className="btn btn-secondary btn-sm" onClick={() => setFRl(kosong)}>Batal ubah</button>}
            <button className="btn btn-primary btn-sm" onClick={simpanRealisasi}>{fRl.id ? 'Simpan perubahan' : '+ Tambah Realisasi'}</button>
          </div>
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
            <button aria-label="Muat ulang" title="Muat ulang" className="btn btn-secondary btn-sm" onClick={loadRekap} disabled={loading}><RefreshCw size={13} className={loading?'animate-spin':''} /></button>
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
                  <tr key={i} style={r.melebihi ? { background:'var(--t-merah-bg0)' } : undefined}>
                    <td className="text-xs">{r.kode_blok}</td>
                    <td className="text-xs">{r.petak}</td>
                    <td className="num font-mono text-xs">{r.luas_rencana ? fmtVol(r.luas_rencana) : '-'}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.r_lalu)}</td>
                    <td className="num font-mono text-xs font-bold">{fmtVol(r.r_ini)}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.r_sd)}</td>
                    <td className="num font-mono text-xs" style={{ color: r.sisa < 0 ? 'var(--c-danger)' : 'var(--c-text)' }}>{r.luas_rencana ? fmtVol(r.sisa) : '-'}</td>
                    <td>{r.melebihi
                      ? <span className="badge" style={{ background:'var(--t-merah-bg2)', color:'var(--t-merah-tx)' }}>Melebihi Rencana</span>
                      : (r.luas_rencana ? <span className="badge" style={{ background:'var(--t-hijau-bg2)', color:'var(--t-hijau-tx2)' }}>Dalam Rencana</span>
                          : <span className="badge" style={{ background:'var(--t-abu-bg)', color:'var(--t-abu-tx2)' }}>Rencana belum di-set</span>)}</td>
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

      {/* Daftar realisasi yang sudah diinput: ubah / hapus satu-satu atau massal */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between flex-wrap gap-2" style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="font-bold text-sm">Daftar Realisasi Luas <span className="text-xs font-normal text-[var(--c-text2)]">· {realList.length} baris</span></span>
        </div>
        <AksiMassal ids={pilihan.pilih} jalur="/laporan/sipashut/luas-petak/realisasi/massal" kunciTgl="tanggal" satuan="baris"
          onSelesai={muatSemua} onBersihkan={pilihan.bersihkan} />
        <div className="overflow-x-auto max-h-96">
          <table className="tbl">
            <thead><tr>
              {canEdit && <th style={{ width: 28 }}><input type="checkbox" aria-label="Pilih semua"
                checked={realList.length > 0 && realList.every(r => pilihan.ada(r.id))} onChange={() => pilihan.semua(realList.map(r => r.id))} /></th>}
              <th>Tanggal</th><th>Blok</th><th>Petak</th><th className="num">Luas (ha)</th><th>Keterangan</th>{canEdit && <th></th>}
            </tr></thead>
            <tbody>
              {realList.length === 0 ? (
                <tr><td colSpan={canEdit ? 7 : 5} className="text-center py-6 text-[var(--c-text2)]">Belum ada data</td></tr>
              ) : realList.map(r => (
                <tr key={r.id}>
                  {canEdit && <td><input type="checkbox" aria-label={`Pilih ${r.petak}`} checked={pilihan.ada(r.id)} onChange={() => pilihan.balik(r.id)} /></td>}
                  <td className="text-xs">{fmtTgl(r.tanggal)}</td>
                  <td className="text-xs">{r.kode_blok}</td>
                  <td className="text-xs">{r.petak}</td>
                  <td className="num font-mono text-xs">{fmtVol(r.luas_ha)}</td>
                  <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                  {canEdit && <td className="whitespace-nowrap">
                    <button className="btn btn-secondary btn-sm px-2" aria-label="Ubah" title="Ubah" onClick={() => ubahRealisasi(r)}><Pencil size={13} /></button>{' '}
                    <button className="btn btn-secondary btn-sm px-2" aria-label="Hapus" title="Hapus" onClick={() => hapusRealisasi(r)}><Trash2 size={13} /></button>
                  </td>}
                </tr>
              ))}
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
  const today = tglLokal(now)

  const [teks, setTeks]       = useState('')
  const [hasil, setHasil]     = useState<Rec | null>(null)
  const [resolving, setResolving] = useState(false)
  const [tanggal, setTanggal] = useState(today)
  const [ket, setKet]         = useState('')
  const [saving, setSaving]   = useState(false)

  const [list, setList]       = useState<Rec[]>([])
  const [totVol, setTotVol]   = useState(0)
  const [fq, setFq]           = useState('')
  const [loading, setLoading] = useState(false)

  const [tahun, setTahun]     = useState(now.getFullYear())
  const [bulan, setBulan]     = useState(now.getMonth() + 1)
  const [rekap, setRekap]     = useState<Rec[]>([])
  const pilihan = usePilihan<string>()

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
  useEffect(() => { loadList() }, []) // eslint-disable-line react-hooks/exhaustive-deps -- muat sekali; pencarian diterapkan dengan Enter
  useEffect(() => { loadRekap() }, [tahun, bulan]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const parseIds = () => teks.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)

  const generate = async () => {
    const ids = parseIds()
    if (!ids.length) return toast.error('Masukkan minimal 1 ID batang / barcode')
    setResolving(true)
    try {
      const { data } = await api.post('/laporan/sipashut/lapor/resolve', { ids })
      setHasil(data.data || [])
    } catch (e) { tampilGalat(e, 'Gagal memproses') }
    finally { setResolving(false) }
  }

  const belum = (hasil || []).filter((r: Rec) => r.found && r.status === 'belum')

  const lapor = async () => {
    if (!belum.length) return toast.error('Tidak ada batang "belum" untuk dilaporkan')
    setSaving(true)
    try {
      const { data } = await api.post('/laporan/sipashut/lapor',
        { ids: belum.map((r: Rec) => r.id_kayu), tanggal_lapor: tanggal, keterangan: ket })
      toast.success(`${data.tersimpan} batang ditandai sudah dilaporkan`)
      setTeks(''); setHasil(null); setKet(''); loadList(); loadRekap()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const batal = async (r: any) => {
    if (!(await confirm({ title:'Batalkan Pelaporan', message:`Batalkan pelaporan batang ${r.id_kayu}?`, confirmText:'Ya', variant: 'danger' }))) return
    try { await api.delete(`/laporan/sipashut/lapor/${encodeURIComponent(r.id_kayu)}`); loadList(); loadRekap() } catch {}
  }

  const Badge = ({ s }: { s: string }) => s === 'sudah'
    ? <span className="badge" style={{ background:'var(--t-hijau-bg2)', color:'var(--t-hijau-tx2)' }}>Sudah Dilaporkan</span>
    : s === 'belum'
      ? <span className="badge" style={{ background:'var(--t-kuning-bg3)', color:'var(--t-oranye-tx2)' }}>Belum Dilaporkan</span>
      : <span className="badge" style={{ background:'var(--t-merah-bg2)', color:'var(--t-merah-tx)' }}>Tidak Ditemukan</span>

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
                {resolving ? <RefreshCw size={13} className="animate-spin" /> : <>Proses</>}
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
                    {hasil.map((r: Rec, i: number) => (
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
            <button aria-label="Muat ulang" title="Muat ulang" className="btn btn-secondary btn-sm" onClick={loadList} disabled={loading}><RefreshCw size={13} className={loading?'animate-spin':''} /></button>
          </div>
        </div>
        <AksiMassal ids={pilihan.pilih} jalur="/laporan/sipashut/lapor/massal" kunciTgl="tanggal_lapor" satuan="batang"
          onSelesai={() => { loadList(); loadRekap() }} onBersihkan={pilihan.bersihkan} />
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr>
              {canEdit && <th style={{ width: 28 }}><input type="checkbox" aria-label="Pilih semua"
                checked={list.length > 0 && list.every(r => pilihan.ada(r.id_kayu))} onChange={() => pilihan.semua(list.map(r => r.id_kayu))} /></th>}
              <th>ID Batang</th><th>ID Barcode</th><th>Jenis</th><th>Blok/Petak</th><th className="num">Vol (m³)</th><th>Tanggal Lapor</th><th>Ket.</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {list.length === 0 ? (
                <tr><td colSpan={canEdit?9:7} className="text-center py-8 text-[var(--c-text2)]">Belum ada batang dilaporkan.</td></tr>
              ) : list.map(r => (
                <tr key={r.id}>
                  {canEdit && <td><input type="checkbox" aria-label={`Pilih ${r.id_kayu}`} checked={pilihan.ada(r.id_kayu)} onChange={() => pilihan.balik(r.id_kayu)} /></td>}
                  <td className="font-mono text-xs">{r.id_kayu}</td>
                  <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                  <td className="text-xs">{r.jenis || '-'}</td>
                  <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                  <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_lapor)}</td>
                  <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                  {canEdit && <td><button aria-label="Hapus" title="Hapus" className="btn btn-secondary btn-sm px-2" onClick={() => batal(r)}><Trash2 size={13} /></button></td>}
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
  const [data,      setData]      = useState<Rec | null>(null)
  const [loading,   setLoading]   = useState(false)

  const load = async () => {
    setLoading(true)
    setData(null)
    try {
      const { data: d } = await api.get('/laporan/sipashut', { params: { tahun, bulan } })
      setData(d)
    } catch { toast.error('Gagal memuat data SIPASHUT') }
    finally  { setLoading(false) }
  }


  const hasAnyData = data && (data.bulan?.length > 0 || data.total?.kategori?.length > 0)

  return (
    <div className="space-y-4">
      {/* ── Filter - sama seperti LMKB ── */}
      <div className="bf p-3 flex flex-wrap items-end gap-3">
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
          <TombolPratinjau kelas="ml-auto"
            target={() => `/api/laporan/sipashut/download?tahun=${tahun}${bulan ? `&bulan=${bulan}` : ''}`}/>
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
          {(data.bulan || []).map((bul: Rec) => (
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
  const [data,      setData]      = useState<Rec | null>(null)
  const [loading,   setLoading]   = useState(false)

  const buildParams = () => {
    const p: Rec = { tahun }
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


  const pct = (v: any) => v == null ? '-' : `${Number(v).toFixed(2)}%`
  const fmtTglRange = (a: any, b: any) => {
    if (!a && !b) return '-'
    const f = (s: any) => s ? s.split('-').reverse().join('-') : ''
    const fa = f(a), fb = f(b)
    return fa === fb ? fa : `${fa} s.d ${fb}`
  }
  const hasRows = data?.rows?.length > 0

  return (
    <div className="space-y-4">
      <div className="bf p-3 flex flex-wrap items-end gap-3">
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
          <TombolPratinjau kelas="ml-auto"
            target={() => `/api/laporan/pemanenan/download?${new URLSearchParams(
              Object.entries(buildParams()).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]))}`}/>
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
                  {data.rows.map((r: Rec, i: number) => (
                    <tr key={i}>
                      <td>{i+1}</td>
                      <td className="font-mono text-[11px]">{r.id_barcode}</td>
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
                      <tr style={{background:'var(--t-kuning-bg)', fontWeight:600}}>
                        <td colSpan={15} style={{color:'var(--t-kuning-tx)'}}>
                          LHP Tanpa Match LHC ({data.unmatched.length} barcode)
                        </td>
                      </tr>
                      {data.unmatched.map((u: Rec, i: number) => (
                        <tr key={`u-${i}`} style={{background:'var(--t-kuning-bg)'}}>
                          <td>{i+1}</td>
                          <td className="font-mono text-[11px]">{u.id_barcode}</td>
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

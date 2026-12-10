/**
 * Template Laporan - editor style & pratinjau.
 */
import { useState, useEffect } from 'react'
import { RefreshCw, Save, ChevronDown, ChevronRight } from 'lucide-react'
import api from '../../utils/api'
import { useConfirm } from '../../components/ConfirmModal'

import type { Rec } from '../../types/data'
const TPL_LIST = [
  { key:'lampiran_bapb',   label:'Lampiran BAPB',    tipe:'xlsx' },
  { key:'rekap_penjualan', label:'Rekap Penjualan',  tipe:'xlsx' },
  { key:'bap_bastk',       label:'BAP BASTK',        tipe:'docx' },
  { key:'bap_bapb',        label:'BAP BAPB',         tipe:'docx' },
  { key:'rekap_skshhk',    label:'Rekap SKSHHK',     tipe:'docx' },
]
const TPL_CONTENT_FIELDS: Rec = {
  lampiran_bapb: [
    { key:'judul',         label:'Judul Dokumen',            group:'Judul' },
    { key:'label_meranti', label:'Label Kelompok Meranti',   group:'Label' },
    { key:'label_rimba',   label:'Label Kelompok Rimba',     group:'Label' },
    { key:'label_indah',   label:'Label Kelompok Kayu Indah',group:'Label' },
    { key:'label_total',   label:'Label Baris Total',        group:'Label' },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: ID Barcode',        group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis Kayu',        group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Ø Pangkal',         group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Ø Ujung',           group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Ø Rata-rata',       group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
  rekap_penjualan: [
    { key:'judul',         label:'Judul Dokumen',            group:'Judul' },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_tgl',       label:'Kolom: Tanggal',           group:'Header Kolom' },
    { key:'col_skshhk',    label:'Kolom: No. SKSHHK',        group:'Header Kolom' },
    { key:'col_dkb',       label:'Kolom: No. DKB',           group:'Header Kolom' },
    { key:'col_pembeli',   label:'Kolom: Pembeli',           group:'Header Kolom' },
    { key:'col_kelompok',  label:'Kolom: Kelompok',          group:'Header Kolom' },
    { key:'col_batang',    label:'Kolom: Jumlah Batang',     group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
  ],
  bap_bastk: [
    { key:'judul',         label:'Judul Dokumen',            group:'Teks Dokumen' },
    { key:'intro',         label:'Paragraf Pembuka',         group:'Teks Dokumen', multi:true },
    { key:'pihak1_sebut',  label:'Sebutan Pihak Pertama',    group:'Teks Dokumen' },
    { key:'pihak2_sebut',  label:'Sebutan Pihak Kedua',      group:'Teks Dokumen' },
    { key:'penutup',       label:'Paragraf Penutup',         group:'Teks Dokumen', multi:true },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: Barcode / ID',      group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis',             group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Dp',                group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Du',                group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Dr',                group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
  bap_bapb: [
    { key:'judul',         label:'Judul Dokumen',            group:'Teks Dokumen' },
    { key:'intro',         label:'Paragraf Pembuka',         group:'Teks Dokumen', multi:true },
    { key:'pihak1_sebut',  label:'Sebutan Pihak Pertama',    group:'Teks Dokumen' },
    { key:'pihak2_sebut',  label:'Sebutan Pihak Kedua',      group:'Teks Dokumen' },
    { key:'penutup',       label:'Paragraf Penutup',         group:'Teks Dokumen', multi:true },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: Barcode / ID',      group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis',             group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Dp',                group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Du',                group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Dr',                group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
  rekap_skshhk: [
    { key:'judul',         label:'Judul Dokumen',            group:'Teks Dokumen' },
    { key:'sub_judul',     label:'Sub Judul',                group:'Teks Dokumen' },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: Barcode',           group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis',             group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Dp',                group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Du',                group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Dr',                group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
}
const TPL_STYLE_ROWS: Rec = {
  lampiran_bapb: [
    { key:'header',    label:'Header Judul',    desc:'Judul & nomor BA' },
    { key:'kelompok',  label:'Header Kelompok', desc:'Baris KEL. MERANTI / RIMBA / KAYU INDAH' },
    { key:'data',      label:'Data (Ganjil)',   desc:'Baris data batang ganjil' },
    { key:'data_alt',  label:'Data (Genap)',    desc:'Baris data batang genap' },
    { key:'total',     label:'Total Kelompok',  desc:'Baris total per kelompok' },
  ],
  rekap_penjualan: [
    { key:'header',    label:'Header Kolom',   desc:'Judul kolom tabel' },
    { key:'data',      label:'Data (Ganjil)',  desc:'Baris data ganjil' },
    { key:'data_alt',  label:'Data (Genap)',   desc:'Baris data genap' },
    { key:'total',     label:'Grand Total',    desc:'Baris total bawah' },
  ],
  bap_bastk: [
    { key:'table_header',   label:'Header Tabel',  desc:'Judul kolom tabel BAP' },
    { key:'table_data',     label:'Baris Data',    desc:'Baris data batang' },
    { key:'table_data_alt', label:'Data (Genap)',  desc:'Baris genap (selang-seling)' },
  ],
  bap_bapb: [
    { key:'table_header',   label:'Header Tabel',  desc:'Judul kolom tabel BAP' },
    { key:'table_data',     label:'Baris Data',    desc:'Baris data batang' },
    { key:'table_data_alt', label:'Data (Genap)',  desc:'Baris genap (selang-seling)' },
  ],
  rekap_skshhk: [
    { key:'table_header',   label:'Header Tabel',  desc:'Judul kolom' },
    { key:'table_data',     label:'Baris Data',    desc:'Baris data' },
    { key:'table_data_alt', label:'Data (Genap)',  desc:'Baris genap' },
  ],
}
const TPL_COLS: Rec = {
  lampiran_bapb: [
    {key:'A',label:'No.',        w:5 },{key:'B',label:'ID Barcode', w:30},
    {key:'C',label:'Jenis Kayu', w:16},{key:'D',label:'Panjang',    w:12},
    {key:'E',label:'Ø Pangkal',  w:12},{key:'F',label:'Ø Ujung',    w:12},
    {key:'G',label:'Ø Rata',     w:10},{key:'H',label:'Volume',     w:12},
    {key:'I',label:'Keterangan', w:22},
  ],
}
const TPL_DEFAULT_STYLE: Rec = {
  lampiran_bapb: {
    header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9,height:16},
    kelompok: {bg:'C6EFCE',color:'000000',bold:true, size:9,height:14},
    data:     {bg:'FFFFFF',color:'000000',bold:false,size:9,height:13},
    data_alt: {bg:'F0F7EE',color:'000000',bold:false,size:9,height:13},
    total:    {bg:'DEEAF1',color:'000000',bold:true, size:9,height:14},
    font:'Calibri', col_widths:{A:5,B:30,C:16,D:12,E:12,F:12,G:10,H:12,I:22},
  },
  rekap_penjualan: {
    header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    data:     {bg:'FFFFFF',color:'000000',bold:false,size:9,height:14},
    data_alt: {bg:'F4F8FC',color:'000000',bold:false,size:9,height:14},
    total:    {bg:'B8D4E8',color:'000000',bold:true, size:10,height:16},
    font:'Calibri',
  },
  bap_bastk: {
    table_header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    table_data:     {bg:'FFFFFF',color:'000000',bold:false,size:9},
    table_data_alt: {bg:'F8FAFC',color:'000000',bold:false,size:9},
    font:'DIN Light', body_size:10, header_size:12, accent_color:'1F3864',
  },
  bap_bapb: {
    table_header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    table_data:     {bg:'FFFFFF',color:'000000',bold:false,size:9},
    table_data_alt: {bg:'F8FAFC',color:'000000',bold:false,size:9},
    font:'DIN Light', body_size:10, header_size:12, accent_color:'1F3864',
  },
  rekap_skshhk: {
    table_header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    table_data:     {bg:'FFFFFF',color:'000000',bold:false,size:9},
    table_data_alt: {bg:'F8FAFC',color:'000000',bold:false,size:9},
    font:'DIN Light', body_size:10, header_size:12, accent_color:'1F3864',
  },
}
const FONT_OPTIONS = ['Calibri','Arial','Times New Roman','DIN Light','Verdana','Tahoma','Garamond']

// ── Color picker ─────────────────────────────────────────────
function ColorSwatch({ value='FFFFFF', onChange }: { value?: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <input type="color" value={`#${value}`}
        onChange={e => onChange(e.target.value.replace('#','').toUpperCase())}
        style={{width:30,height:30,padding:0,border:'1px solid var(--c-border)',borderRadius:4,cursor:'pointer'}}/>
      <input type="text" value={value}
        onChange={e => { const v=e.target.value.replace(/[^0-9A-Fa-f]/g,'').toUpperCase().slice(0,6); onChange(v) }}
        className="input input-sm font-mono" style={{width:88,fontSize:12}} placeholder="RRGGBB"/>
      <span className="rounded px-2 py-0.5 text-xs font-bold border"
        style={{background:`#${value}`,color:'#000',borderColor:'#ccc',minWidth:32,textAlign:'center'}}>
        Aa
      </span>
    </div>
  )
}

// ── HTML Preview ─────────────────────────────────────────────
function TplPreview({ tplKey, style={}, content={} }: { tplKey: string; style?: Rec; content?: Rec }) {
  const thSt = {
    background: `#${style.table_header?.bg||style.header?.bg||'1F3864'}`,
    color:      `#${style.table_header?.color||style.header?.color||'FFFFFF'}`,
    fontWeight: 700, padding:'4px 7px', border:'1px solid #aaa',
    fontSize: style.table_header?.size||style.header?.size||9,
    fontFamily: style.font||'Calibri', whiteSpace:'nowrap',
  }
  const td = (alt=false) => ({
    background: `#${alt ? (style.table_data_alt?.bg||style.data_alt?.bg||'F8FAFC')
                        : (style.table_data?.bg||style.data?.bg||'FFFFFF')}`,
    color:      `#${alt ? (style.table_data_alt?.color||style.data_alt?.color||'000000')
                        : (style.table_data?.color||style.data?.color||'000000')}`,
    fontWeight: alt ? (style.table_data_alt?.bold||style.data_alt?.bold ? 700:400)
                    : (style.table_data?.bold||style.data?.bold ? 700:400),
    fontSize: style.table_data?.size||style.data?.size||9,
    padding:'3px 6px', border:'1px solid #ddd',
    fontFamily: style.font||'Calibri', whiteSpace:'nowrap',
  })
  const hdrBg   = `#${style.accent_color||style.header?.bg||'1F3864'}`
  const hdrClr  = `#${style.header?.color||'FFFFFF'}`
  const bodyFont= style.font||'Calibri'
  const bodySz  = style.body_size||10

  if (tplKey === 'lampiran_bapb') {
    const kg  = style.kelompok||{}; const tot = style.total||{}
    const grpSt = {background:`#${kg.bg||'C6EFCE'}`,color:`#${kg.color||'000000'}`,
      fontWeight:700,fontSize:kg.size||9,padding:'3px 7px',border:'1px solid #ccc',fontFamily:bodyFont}
    const totSt = {background:`#${tot.bg||'DEEAF1'}`,color:`#${tot.color||'000000'}`,
      fontWeight:700,fontSize:tot.size||9,padding:'3px 7px',border:'1px solid #ccc',fontFamily:bodyFont}
    const hds = [content.col_no||'No.',content.col_barcode||'ID Barcode',content.col_jenis||'Jenis Kayu',
      content.col_panjang||'Panjang (m)',content.col_dp||'Ø Pangkal',content.col_du||'Ø Ujung',
      content.col_dr||'Ø Rata',content.col_vol||'Volume (m³)',content.col_ket||'Keterangan']
    return (
      <div className="rounded border overflow-hidden text-xs" style={{borderColor:'var(--c-border)'}}>
        <div style={{background:hdrBg,color:hdrClr,padding:'6px 10px',fontWeight:700,fontSize:12,fontFamily:bodyFont}}>
          {content.judul||'DAFTAR KAYU BULAT - BATANG PER BATANG'}
        </div>
        <div style={{background:'#EBF0F8',color:'#2E4057',padding:'3px 10px',fontSize:11,fontFamily:bodyFont}}>
          Lampiran BA No. BAPB-KB-2026-001 - 11 April 2026 - TPK Antara KM 0
        </div>
        <div style={{overflowX:'auto'}}>
          <table style={{borderCollapse:'collapse',width:'100%'}}>
            <thead><tr>{hds.map((h,i)=><th key={i} style={thSt}>{h}</th>)}</tr></thead>
            <tbody>
              <tr><td colSpan={9} style={grpSt}>{content.label_meranti||'KEL. MERANTI'}</td></tr>
              <tr>{['1','ITCI-001','Meranti','6.0','45','38','41','0.8400','BAIK : 0'].map((v,i)=><td key={i} style={td(false)}>{v}</td>)}</tr>
              <tr>{['2','ITCI-002','Meranti','7.0','52','44','48','1.3200','BAIK : 0'].map((v,i)=><td key={i} style={td(true)}>{v}</td>)}</tr>
              <tr><td colSpan={7} style={totSt}>{content.label_total||'Total'}</td>
                <td style={totSt}>2.1600</td><td style={totSt}></td></tr>
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  if (tplKey === 'rekap_penjualan') {
    const totSt = {background:`#${style.total?.bg||'B8D4E8'}`,color:`#${style.total?.color||'000000'}`,
      fontWeight:700,fontSize:style.total?.size||10,padding:'3px 7px',border:'1px solid #ccc',fontFamily:bodyFont}
    const hds = [content.col_no||'No.',content.col_tgl||'Tanggal',content.col_skshhk||'No. SKSHHK',
      content.col_dkb||'No. DKB',content.col_pembeli||'Pembeli',content.col_kelompok||'Kelompok',
      content.col_batang||'Batang',content.col_vol||'Volume (m³)']
    return (
      <div className="rounded border overflow-hidden text-xs" style={{borderColor:'var(--c-border)'}}>
        <div style={{background:hdrBg,color:hdrClr,padding:'6px 10px',fontWeight:700,fontSize:12,fontFamily:bodyFont}}>
          {content.judul||'REKAP PENJUALAN KAYU BULAT'}
        </div>
        <div style={{overflowX:'auto'}}>
          <table style={{borderCollapse:'collapse',width:'100%'}}>
            <thead><tr>{hds.map((h,i)=><th key={i} style={thSt}>{h}</th>)}</tr></thead>
            <tbody>
              <tr>{['1','01/04/2026','SK-001','DKB-001','PT. ABC','Meranti','2','1.84'].map((v,i)=><td key={i} style={td(false)}>{v}</td>)}</tr>
              <tr>{['2','02/04/2026','SK-002','DKB-002','PT. XYZ','RC','1','0.72'].map((v,i)=><td key={i} style={td(true)}>{v}</td>)}</tr>
              <tr><td colSpan={6} style={{...totSt,textAlign:'center'}}>GRAND TOTAL</td>
                <td style={totSt}>3</td><td style={totSt}>2.5600</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  // Word templates (BAP BASTK, BAP BAPB, Rekap SKSHHK)
  const cols = tplKey==='rekap_skshhk'
    ? [content.col_no||'No.',content.col_barcode||'Barcode',content.col_jenis||'Jenis',
       content.col_panjang||'Panjang',content.col_dp||'Dp',content.col_du||'Du',
       content.col_dr||'Dr',content.col_vol||'Volume',content.col_ket||'Ket.']
    : [content.col_no||'No.',content.col_barcode||'Barcode/ID',content.col_jenis||'Jenis',
       content.col_panjang||'P (m)',content.col_dp||'Dp',content.col_du||'Du',
       content.col_dr||'Dr',content.col_vol||'V (m³)',content.col_ket||'Ket.']
  const sampleRows = [
    ['1','ITCI-001','Meranti','6.0','45','38','41','0.8400','BAIK'],
    ['2','ITCI-002','RC','7.0','52','44','48','1.3200','BAIK'],
  ]
  return (
    <div className="rounded border overflow-hidden text-xs" style={{borderColor:'var(--c-border)',fontFamily:bodyFont}}>
      <div style={{background:hdrBg,color:hdrClr,padding:'8px 12px',fontWeight:700,fontSize:style.header_size||12}}>
        {content.judul||'BERITA ACARA'}
      </div>
      {content.sub_judul && (
        <div style={{background:'#f8fafc',padding:'4px 12px',fontSize:11,color:'#555'}}>
          {content.sub_judul}
        </div>
      )}
      {content.intro && (
        <div style={{padding:'6px 12px 2px',fontSize:bodySz,color:'#333'}}>
          {content.intro}
        </div>
      )}
      {(content.pihak1_sebut||content.pihak2_sebut) && (
        <div style={{padding:'2px 12px 4px 24px',fontSize:bodySz}}>
          <div>1. <strong>{content.pihak1_sebut||'Pihak Pertama'}</strong>: [Nama & Jabatan]</div>
          <div>2. <strong>{content.pihak2_sebut||'Pihak Kedua'}</strong>: [Nama & Jabatan]</div>
        </div>
      )}
      <div style={{padding:'4px 12px',overflowX:'auto'}}>
        <table style={{borderCollapse:'collapse',width:'100%'}}>
          <thead><tr>{cols.map((c,i)=><th key={i} style={thSt}>{c}</th>)}</tr></thead>
          <tbody>
            {sampleRows.map((r,ri)=>(
              <tr key={ri}>{r.map((v,ci)=><td key={ci} style={td(ri%2===1)}>{v}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {content.penutup && (
        <div style={{padding:'4px 12px 8px',fontSize:bodySz,color:'#555',fontStyle:'italic'}}>
          {content.penutup}
        </div>
      )}
    </div>
  )
}

// ── Komponen utama ────────────────────────────────────────────
export function TabTemplateStyle() {
  const confirmDialog = useConfirm()
  const [selected, setSelected]   = useState('lampiran_bapb')
  const [editorTab, setEditorTab] = useState('konten')
  const [content, setContent]     = useState<Rec>({})
  const [style, setStyle]         = useState<Rec>({})
  const [loading, setLoading]     = useState(true)
  const [saving, setSaving]       = useState(false)
  const [saved, setSaved]         = useState<'konten' | 'style' | null>(null)
  const [activeRow, setActiveRow] = useState<string | null>(null)
  const [openGrp, setOpenGrp]     = useState<Rec>({})

  const tplMeta   = TPL_LIST.find(t => t.key === selected)
  const fields    = TPL_CONTENT_FIELDS[selected] || []
  const styleRows = TPL_STYLE_ROWS[selected] || []
  const cols      = TPL_COLS[selected] || []
  const dflt      = TPL_DEFAULT_STYLE[selected] || {}

  const load = async () => {
    setLoading(true); setSaved(null)
    try {
      const [rc, rs] = await Promise.all([
        api.get(`/template/content/${selected}`).catch(() => ({ data: {} })),
        api.get(`/template/style/${selected}`).catch(() => ({ data: {} })),
      ])
      setContent(rc.data || {})
      // deep merge style dengan default
      const merged = { ...dflt }
      for (const k of Object.keys(dflt)) {
        if (typeof dflt[k] === 'object' && dflt[k] !== null && !Array.isArray(dflt[k]))
          merged[k] = { ...dflt[k], ...(rs.data?.[k] || {}) }
        else
          merged[k] = rs.data?.[k] ?? dflt[k]
      }
      setStyle(merged)
      setActiveRow(styleRows[0]?.key || null)
      const grps = [...new Set(fields.map((f: Rec) => f.group))]
      setOpenGrp(Object.fromEntries(grps.map(g => [g, true])))
    } catch {
      setContent({}); setStyle({ ...dflt })
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [selected]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const setRowProp = (rk: any, prop: any, val: any) =>
    setStyle(s => ({ ...s, [rk]: { ...s[rk], [prop]: val } }))
  const setColW = (c: any, v: any) =>
    setStyle(s => ({ ...s, col_widths: { ...(s.col_widths || {}), [c]: Number(v) || 0 } }))
  const setField = (k: string, v: any) => setContent(s => ({ ...s, [k]: v }))

  const saveContent = async () => {
    setSaving(true)
    try {
      await api.put(`/template/content/${selected}`, content)
      setSaved('konten'); setTimeout(() => setSaved(null), 3000)
    } catch {}
    finally { setSaving(false) }
  }
  const saveStyle = async () => {
    setSaving(true)
    try {
      await api.put(`/template/style/${selected}`, style)
      setSaved('style'); setTimeout(() => setSaved(null), 3000)
    } catch {}
    finally { setSaving(false) }
  }

  const groups = [...new Set<string>(fields.map((f: Rec) => f.group))]
  const curRow = (activeRow && style[activeRow]) || {}

  return (
    <div className="space-y-4">

      {/* Template selector */}
      <div className="card p-3">
        <div className="text-xs font-semibold mb-2" style={{ color:'var(--c-text2)' }}>PILIH TEMPLATE</div>
        <div className="flex flex-wrap gap-2">
          {TPL_LIST.map(t => (
            <button key={t.key} onClick={() => setSelected(t.key)}
              className="btn btn-sm flex items-center gap-1.5"
              style={{
                background: selected === t.key ? 'var(--c-accent)' : 'var(--c-surface2)',
                color:      selected === t.key ? '#fff' : 'var(--c-text)',
                fontWeight: selected === t.key ? 600 : 400,
                border:     `1px solid ${selected === t.key ? 'transparent' : 'var(--c-border)'}`,
              }}>
              {t.label}
              <span className="text-xs rounded px-1" style={{ background:'rgba(255,255,255,.15)', fontSize:11 }}>
                .{t.tipe}
              </span>
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="card p-8 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat...</div>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns:'360px 1fr' }}>

          {/* ── Panel kiri ── */}
          <div className="space-y-3">

            {/* Tab konten / style */}
            <div className="flex gap-1 p-1 rounded-lg" style={{ background:'var(--c-surface2)' }}>
              {[{ id:'konten', label:'📝  Konten & Teks' }, { id:'style', label:'🎨  Style & Tampilan' }].map(t => (
                <button key={t.id} onClick={() => setEditorTab(t.id)}
                  className="flex-1 px-3 py-1.5 rounded text-xs font-medium transition-colors"
                  style={{
                    background: editorTab === t.id ? 'var(--c-accent)' : 'transparent',
                    color:      editorTab === t.id ? '#fff' : 'var(--c-text2)',
                  }}>{t.label}</button>
              ))}
            </div>

            {/* ── Tab Konten ── */}
            {editorTab === 'konten' && (
              <>
                {groups.map(grp => {
                  const grpFields = fields.filter((f: Rec) => f.group === grp)
                  const isOpen = openGrp[grp] !== false
                  return (
                    <div key={grp} className="card overflow-hidden">
                      <button
                        className="w-full flex items-center justify-between px-4 py-2.5"
                        onClick={() => setOpenGrp(s => ({ ...s, [grp]: !isOpen }))}
                        style={{ background:'var(--c-surface2)' }}>
                        <span className="text-xs font-semibold">{grp}</span>
                        {isOpen ? <ChevronDown size={12}/> : <ChevronRight size={12}/>}
                      </button>
                      {isOpen && (
                        <div className="p-3 space-y-2.5">
                          {grpFields.map((f: Rec) => (
                            <div key={f.key}>
                              <label className="label text-xs mb-1">{f.label}</label>
                              {f.multi
                                ? <textarea rows={2} value={content[f.key] || ''}
                                    onChange={e => setField(f.key, e.target.value)}
                                    className="input w-full text-xs" style={{ resize:'vertical', fontSize:11 }}/>
                                : <input value={content[f.key] || ''}
                                    onChange={e => setField(f.key, e.target.value)}
                                    className="input input-sm w-full"/>
                              }
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}

                <button onClick={saveContent} disabled={saving}
                  className="btn btn-primary w-full flex items-center justify-center gap-2">
                  {saving ? <RefreshCw size={13} className="animate-spin"/> : <Save size={13}/>}
                  {saved === 'konten' ? '✓ Tersimpan!' : 'Simpan Konten'}
                </button>
                {tplMeta?.tipe === 'docx' && (
                  <p className="text-xs text-center" style={{ color:'var(--c-text2)' }}>
                    Untuk template Word yang diupload, tambahkan <code>{'{{judul}}'}</code>,&nbsp;
                    <code>{'{{intro}}'}</code>, <code>{'{{col_no}}'}</code> dll. di berkas .docx agar mengikuti editor ini.
                  </p>
                )}
              </>
            )}

            {/* ── Tab Style ── */}
            {editorTab === 'style' && (
              <>
                {/* Font global */}
                <div className="card p-4 space-y-3">
                  <div className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>FONT & UKURAN</div>
                  <div>
                    <label className="label text-xs">Jenis Font</label>
                    <select value={style.font || 'Calibri'}
                      onChange={e => setStyle(s => ({ ...s, font: e.target.value }))}
                      className="input input-sm w-full">
                      {FONT_OPTIONS.map(f => <option key={f}>{f}</option>)}
                    </select>
                  </div>
                  {'body_size' in dflt && (
                    <div className="flex gap-3">
                      <div>
                        <label className="label text-xs">Ukuran Body</label>
                        <input type="number" min={8} max={16} value={style.body_size || 10}
                          onChange={e => setStyle(s => ({ ...s, body_size: Number(e.target.value) }))}
                          className="input input-sm" style={{ width:64 }}/>
                      </div>
                      <div>
                        <label className="label text-xs">Ukuran Heading</label>
                        <input type="number" min={10} max={20} value={style.header_size || 12}
                          onChange={e => setStyle(s => ({ ...s, header_size: Number(e.target.value) }))}
                          className="input input-sm" style={{ width:64 }}/>
                      </div>
                    </div>
                  )}
                  {'accent_color' in dflt && (
                    <div>
                      <label className="label text-xs">Warna Header / Aksen</label>
                      <ColorSwatch value={style.accent_color || '1F3864'}
                        onChange={(v: any) => setStyle(s => ({ ...s, accent_color: v }))}/>
                    </div>
                  )}
                </div>

                {/* Row style selector */}
                <div className="card p-4">
                  <div className="text-xs font-semibold mb-3" style={{ color:'var(--c-text2)' }}>WARNA BARIS</div>
                  <div className="space-y-1 mb-4">
                    {styleRows.map((r: Rec) => (
                      <button key={r.key} onClick={() => setActiveRow(r.key)}
                        className="w-full text-left px-3 py-2 rounded text-xs flex items-center justify-between gap-2"
                        style={{
                          background: activeRow === r.key ? 'var(--c-accent)' : 'var(--c-surface2)',
                          color:      activeRow === r.key ? '#fff' : 'var(--c-text)',
                        }}>
                        <div>
                          <div className="font-medium">{r.label}</div>
                          <div style={{ opacity:.65, fontSize:11 }}>{r.desc}</div>
                        </div>
                        <span className="rounded px-2 py-0.5 text-xs font-bold flex-shrink-0 border"
                          style={{ background:`#${style[r.key]?.bg||'FFF'}`, color:`#${style[r.key]?.color||'000'}`, borderColor:'#ccc' }}>
                          Aa
                        </span>
                      </button>
                    ))}
                  </div>

                  {activeRow && (
                    <div className="space-y-3 pt-3" style={{ borderTop:'1px solid var(--c-border)' }}>
                      <div className="text-xs font-semibold" style={{ color:'var(--c-accent)' }}>
                        ✏ {styleRows.find((r: Rec) => r.key === activeRow)?.label}
                      </div>
                      <div>
                        <label className="label text-xs">Warna Background</label>
                        <ColorSwatch value={curRow.bg || 'FFFFFF'}
                          onChange={(v: any) => setRowProp(activeRow!, 'bg', v)}/>
                      </div>
                      <div>
                        <label className="label text-xs">Warna Teks</label>
                        <ColorSwatch value={curRow.color || '000000'}
                          onChange={(v: any) => setRowProp(activeRow!, 'color', v)}/>
                      </div>
                      <div className="flex items-end gap-4">
                        <div className="flex-1">
                          <label className="label text-xs">Ukuran Font - {curRow.size || 9}pt</label>
                          <input type="range" min={7} max={14} step={0.5}
                            value={curRow.size || 9}
                            onChange={e => setRowProp(activeRow!, 'size', Number(e.target.value))}
                            className="w-full"/>
                        </div>
                        <div>
                          <label className="label text-xs">Tebal</label>
                          <button onClick={() => setRowProp(activeRow!, 'bold', !curRow.bold)}
                            className="btn btn-sm px-3 font-bold"
                            style={{
                              background: curRow.bold ? 'var(--c-accent)' : 'var(--c-surface2)',
                              color:      curRow.bold ? '#fff' : 'var(--c-text)',
                            }}>B</button>
                        </div>
                      </div>
                      {'height' in (curRow) && (
                        <div>
                          <label className="label text-xs">Tinggi Baris (pt)</label>
                          <input type="number" min={10} max={40} value={curRow.height || 13}
                            onChange={e => setRowProp(activeRow!, 'height', Number(e.target.value))}
                            className="input input-sm" style={{ width:72 }}/>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Lebar kolom hanya untuk xlsx */}
                {cols.length > 0 && (
                  <div className="card p-4">
                    <div className="text-xs font-semibold mb-3" style={{ color:'var(--c-text2)' }}>LEBAR KOLOM</div>
                    <div className="space-y-1.5">
                      {cols.map((c: Rec) => (
                        <div key={c.key} className="flex items-center gap-2">
                          <span className="font-mono text-xs w-5" style={{ color:'var(--c-text2)' }}>{c.key}</span>
                          <span className="text-xs flex-1" style={{ color:'var(--c-text)' }}>{c.label}</span>
                          <input type="number" min={3} max={60}
                            value={style.col_widths?.[c.key] ?? c.w}
                            onChange={e => setColW(c.key, e.target.value)}
                            className="input input-sm font-mono text-right" style={{ width:56, fontSize:12 }}/>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex gap-2">
                  <button onClick={saveStyle} disabled={saving}
                    className="btn btn-primary flex-1 flex items-center justify-center gap-2">
                    {saving ? <RefreshCw size={13} className="animate-spin"/> : <Save size={13}/>}
                    {saved === 'style' ? '✓ Tersimpan!' : 'Simpan Style'}
                  </button>
                  <button onClick={async () => { if (await confirmDialog({ title: 'Reset Style', message: 'Reset style ke default?', confirmText: 'Ya, Reset', variant: 'warn' })) setStyle({...dflt}) }}
                    className="btn btn-secondary px-3" title="Reset ke default">
                    <RefreshCw size={13}/>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* ── Panel kanan: preview ── */}
          <div className="space-y-3">
            <div className="card p-4">
              <div className="text-xs font-semibold mb-3 flex items-center gap-2" style={{ color:'var(--c-text2)' }}>
                PREVIEW LANGSUNG
                <span style={{ opacity:.55, fontSize:11 }}>diperbarui otomatis saat mengedit</span>
              </div>
              <TplPreview tplKey={selected} style={style} content={content}/>
            </div>

            <div className="card p-3 text-xs space-y-1" style={{ color:'var(--c-text2)' }}>
              <div className="font-semibold mb-1">CARA KERJA</div>
              {tplMeta?.tipe === 'xlsx' ? (
                <>
                  <div>• Konten &amp; style langsung diterapkan saat cetak/download Excel</div>
                  <div>• Tidak perlu mengunggah berkas - semua dikontrol dari editor ini</div>
                </>
              ) : (
                <>
                  <div>• Konten teks dimasukkan ke dokumen Word saat generate &amp; cetak</div>
                  <div>• Pada template yang diupload, gunakan <code>{'{{judul}}'}</code> dll. agar mengikuti editor</div>
                  <div>• Style digunakan saat generate template baru</div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

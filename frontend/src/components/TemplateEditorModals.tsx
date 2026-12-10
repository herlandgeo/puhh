/**
 * TemplateEditorModals.jsx
 * WYSIWYG editor modals untuk template laporan PUHH
 *
 * ExcelEditorModal  - untuk template .xlsx menggunakan SheetJS + grid editor
 * WordEditorModal   - untuk template .docx menggunakan TipTap rich-text editor
 */

import { useEffect, useState, useRef, useCallback, type ReactNode, type MouseEvent as ReactMouseEvent } from 'react'
import { X, Save, RefreshCw, AlertCircle, Info, Table, Bold,
         Italic, Underline, AlignLeft, AlignCenter, AlignRight,
         List, ListOrdered, Minus, Plus, Trash2, Code } from 'lucide-react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Table as TableExt } from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'
import { Color } from '@tiptap/extension-color'
import { TextStyle } from '@tiptap/extension-text-style'
import { Highlight } from '@tiptap/extension-highlight'
import * as XLSX from 'xlsx-js-style'
import api from '../utils/api'
import { useConfirm } from './ConfirmModal'

import type { Rec } from '../types/data'
// ═══════════════════════════════════════════════════════════
// SHARED: Modal wrapper
// ═══════════════════════════════════════════════════════════

function ModalShell({ title, subtitle, tipe, onClose, children, saving, loading = false, onSave, saveLabel = 'Simpan Template', isDirty = false, savedOk = false, error = null, onClearError }: { title: ReactNode; subtitle: any; tipe: string; onClose: (...args: any[]) => any; children: ReactNode; saving?: boolean; loading?: boolean; onSave: (...args: any[]) => any; saveLabel?: string; isDirty?: boolean; savedOk?: boolean; error?: string | null; onClearError: (...args: any[]) => any }) {
  const confirmDialog = useConfirm()
  // Konfirmasi sebelum tutup jika ada perubahan belum disimpan
  const handleClose = useCallback(async () => {
    if (isDirty && !await confirmDialog({
      title: 'Tutup Editor',
      message: 'Ada perubahan yang belum disimpan.\nTutup tanpa menyimpan?',
      confirmText: 'Ya, Tutup',
      variant: 'warn',
    })) return
    onClose()
  }, [isDirty, onClose, confirmDialog])

  // Close on Escape
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') handleClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [handleClose])

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col"
      style={{ background: 'rgba(0,0,0,0.7)' }}
      onClick={e => { if (e.target === e.currentTarget) handleClose() }}
    >
      <div
        className="flex flex-col m-4 rounded-xl overflow-hidden"
        style={{ background: 'var(--c-surface)', flex: 1, minHeight: 0, maxHeight: 'calc(100vh - 2rem)' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 flex-shrink-0"
          style={{ background: tipe === 'xlsx' ? '#065f46' : '#1e3a5f', borderBottom: '1px solid var(--c-border)' }}>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-base text-white">{title}</span>
              {savedOk && !isDirty && (
                <span className="text-xs px-2 py-0.5 rounded-full font-medium"
                  style={{ background: 'rgba(52,211,153,0.25)', color: '#6ee7b7', border: '1px solid rgba(52,211,153,0.4)' }}>
                  ✓ Tersimpan
                </span>
              )}
              {isDirty && (
                <span className="text-xs px-2 py-0.5 rounded-full font-medium"
                  style={{ background: 'rgba(251,191,36,0.25)', color: '#fbbf24', border: '1px solid rgba(251,191,36,0.4)' }}>
                  ● Belum disimpan
                </span>
              )}
            </div>
            {subtitle && <div className="text-xs mt-0.5" style={{ color: 'rgba(255,255,255,0.7)' }}>{subtitle}</div>}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onSave}
              disabled={saving || loading}
              title={loading ? 'Tunggu hingga template selesai dimuat' : ''}
              className="flex items-center gap-1.5 px-4 py-2 rounded text-sm font-semibold"
              style={{ background: '#fff', color: tipe === 'xlsx' ? '#065f46' : '#1e3a5f', opacity: (saving || loading) ? 0.5 : 1 }}
            >
              {saving
                ? <RefreshCw size={14} className="animate-spin" />
                : <Save size={14} />}
              {saving ? 'Menyimpan…' : loading ? 'Memuat…' : saveLabel}
            </button>
            <button aria-label="Tutup" title="Tutup" onClick={handleClose} className="p-1.5 rounded hover:bg-white/20 text-white">
              <X size={18} />
            </button>
          </div>
        </div>
        {/* Error banner - selalu terlihat, di luar area scroll */}
        {error && (
          <div className="flex items-start gap-2 px-4 py-2.5 flex-shrink-0 text-sm font-medium"
            style={{ background: '#b91c1c', color: '#fff', borderBottom: '1px solid #991b1b' }}>
            <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
            <span className="flex-1">{error}</span>
            {onClearError && (
              <button aria-label="Tutup pesan galat" title="Tutup pesan galat" onClick={onClearError} className="flex-shrink-0 hover:opacity-70 ml-2">
                <X size={14} />
              </button>
            )}
          </div>
        )}
        {/* Content */}
        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          {children}
        </div>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════
// EXCEL EDITOR MODAL  (SheetJS · formula bar · borders · font · variabel · template)
// ═══════════════════════════════════════════════════════════

// ── Constants ────────────────────────────────────────────────
const _FONTS = ['Calibri','Arial','Times New Roman','DIN Light','Tahoma','Verdana','Courier New','Georgia']
const _SIZES = [8,9,10,11,12,14,16,18,20,24]

// Default cell meta  (wt=wrap text, va=vertical-align, bc=border-color hex)
const _DM = { b:false,i:false,a:'left',bg:'',fc:'000000',font:'Calibri',size:10,bl:0,br:0,bt:0,bb:0,bc:'000000',wt:false,va:'center' }
const _mk  = (o={}) => ({..._DM,...o})
// Meta helpers: Header, Subheader, Bordered data cell
const _MH  = (o={}) => _mk({b:true,bg:'1F3864',fc:'FFFFFF',size:10,bl:1,br:1,bt:1,bb:1,a:'center',...o})
const _MS  = (o={}) => _mk({b:true,bg:'2E4057',fc:'FFFFFF',size:9, bl:1,br:1,bt:1,bb:1,a:'center',...o})
const _MB  = (o={}) => _mk({bl:1,br:1,bt:1,bb:1,...o})
const _ML  = (o={}) => _mk({bg:'EBF0F8',fc:'1e3a5f',bl:1,br:1,bt:1,bb:1,...o}) // light blue info row

// ── Complete variable list (matches backend context keys) ────
const _TEMPLATE_VARS = {
  lampiran_bapb: [
    { group: 'Dokumen', items: [
      { name: 'no_urut',             desc: 'Nomor urut BA saja (125, 126…)' },
      { name: 'no_ba',               desc: 'No. BA lengkap dari DB' },
      { name: 'nomor_ba',            desc: 'Nomor BA format lengkap' },
      { name: 'tanggal_ba',          desc: 'Tanggal BA (teks: 11 April 2026)' },
      { name: 'tanggal_ba_raw',      desc: 'Tanggal BA format YYYY-MM-DD' },
      { name: 'tahun_ba',            desc: 'Tahun BA (2026)' },
      { name: 'bulan_ba',            desc: 'Bulan BA (April)' },
      { name: 'tanggal_ddmm',        desc: 'Tanggal BA format DDMM (0804)' },
      { name: 'tanggal_ddmm_yyyy',   desc: 'Tanggal BA format DDMM/YYYY (0804/2026)' },
      { name: 'nama_tpk',            desc: 'Nama TPK' },
      { name: 'kode_tpk',            desc: 'Kode TPK' },
      { name: 'no_skshhk',           desc: 'Nomor SKSHHK' },
      { name: 'no_dkb',              desc: 'Nomor DKB' },
    ]},
    { group: 'Pihak', items: [
      { name: 'petugas_ganisph',     desc: 'Nama Petugas GanisPH' },
      { name: 'no_reg_ganisph',      desc: 'No. Registrasi GanisPH' },
      { name: 'nama_pembeli',        desc: 'Nama Pembeli / Penerima' },
      { name: 'alamat_pembeli',      desc: 'Alamat Pembeli' },
      { name: 'tujuan_pembeli',      desc: 'Kota Tujuan Pengiriman' },
      { name: 'lokasi_bongkar',      desc: 'Lokasi Bongkar' },
      { name: 'nama_pembeli_ttd',    desc: 'Nama Pembeli (TTD)' },
    ]},
    { group: 'Total', items: [
      { name: 'total_batang',        desc: 'Total Jumlah Batang' },
      { name: 'total_volume',        desc: 'Total Volume (m³)' },
    ]},
    { group: 'Kolom Data Batang', items: [
      { name: 'id_barcode',          desc: 'No. Barcode Kayu' },
      { name: 'id_kayu',             desc: 'ID Kayu' },
      { name: 'jenis',               desc: 'Jenis Kayu' },
      { name: 'kelompok_jenis',      desc: 'Kelompok Jenis (Meranti/RC/KI)' },
      { name: 'panjang_m',           desc: 'Panjang (m)' },
      { name: 'diameter_pangkal_cm', desc: 'Ø Pangkal (cm)' },
      { name: 'diameter_ujung_cm',   desc: 'Ø Ujung (cm)' },
      { name: 'diameter_rata_cm',    desc: 'Ø Rata-rata (cm)' },
      { name: 'volume_m3',           desc: 'Volume (m³)' },
      { name: 'keterangan',          desc: 'Keterangan / Kondisi' },
    ]},
  ],
  rekap_penjualan: [
    { group: 'Header Laporan', items: [
      { name: 'nama_pembeli',        desc: 'Nama Pembeli / Tujuan' },
      { name: 'tgl_dari',            desc: 'Tanggal Dari' },
      { name: 'tgl_ke',              desc: 'Tanggal Sampai' },
      { name: 'periode_label',       desc: 'Label Periode (teks)' },
      { name: 'po_perjanjian',       desc: 'Nomor PO / Perjanjian' },
    ]},
    { group: 'Data Penjualan', items: [
      { name: 'no_skshhk',           desc: 'Nomor SKSHHK' },
      { name: 'no_dkb',              desc: 'Nomor DKB' },
      { name: 'tanggal_skshhk',      desc: 'Tanggal SKSHHK' },
      { name: 'pembeli',             desc: 'Nama Pembeli' },
      { name: 'kelompok_jenis',      desc: 'Kelompok Jenis Kayu' },
      { name: 'total_batang',        desc: 'Total Batang' },
      { name: 'total_volume',        desc: 'Total Volume (m³)' },
    ]},
    { group: 'Kelas Diameter', items: [
      { name: 'kbk_btg',             desc: 'KBK ≤19 cm - Batang' },
      { name: 'kbk_vol',             desc: 'KBK ≤19 cm - m³' },
      { name: 'kbs_btg',             desc: 'KBS 20-29 cm - Batang' },
      { name: 'kbs_vol',             desc: 'KBS 20-29 cm - m³' },
      { name: 'kb30_btg',            desc: 'KB30 30-39 cm - Batang' },
      { name: 'kb30_vol',            desc: 'KB30 30-39 cm - m³' },
      { name: 'kb40_btg',            desc: 'KB40 40-49 cm - Batang' },
      { name: 'kb40_vol',            desc: 'KB40 40-49 cm - m³' },
      { name: 'kb50_btg',            desc: 'KB50 50-59 cm - Batang' },
      { name: 'kb50_vol',            desc: 'KB50 50-59 cm - m³' },
      { name: 'kb60_btg',            desc: 'KB60 ≥60 cm - Batang' },
      { name: 'kb60_vol',            desc: 'KB60 ≥60 cm - m³' },
    ]},
  ],
  lmkb: [
    { group: 'Periode & Lokasi', items: [
      { name: 'bulan',               desc: 'Nama Bulan' },
      { name: 'tahun',               desc: 'Tahun' },
      { name: 'nama_tpk',            desc: 'Nama TPK' },
      { name: 'kode_tpk',            desc: 'Kode TPK' },
      { name: 'no_urut',             desc: 'Nomor Urut Laporan' },
    ]},
    { group: 'Data Stok', items: [
      { name: 'kelompok_jenis',      desc: 'Kelompok Jenis Kayu' },
      { name: 'kelas_diam',          desc: 'Kelas Diameter' },
      { name: 'stok_awal_btg',       desc: 'Stok Awal (Batang)' },
      { name: 'stok_awal_vol',       desc: 'Stok Awal (m³)' },
      { name: 'masuk_lhp_btg',       desc: 'Masuk dari LHP (Batang)' },
      { name: 'masuk_lhp_vol',       desc: 'Masuk dari LHP (m³)' },
      { name: 'masuk_bucking_btg',   desc: 'Masuk Bucking (Batang)' },
      { name: 'masuk_bucking_vol',   desc: 'Masuk Bucking (m³)' },
      { name: 'keluar_jual_btg',     desc: 'Keluar Penjualan (Batang)' },
      { name: 'keluar_jual_vol',     desc: 'Keluar Penjualan (m³)' },
      { name: 'keluar_industri_btg', desc: 'Keluar Industri (Batang)' },
      { name: 'keluar_industri_vol', desc: 'Keluar Industri (m³)' },
      { name: 'stok_akhir_btg',      desc: 'Stok Akhir (Batang)' },
      { name: 'stok_akhir_vol',      desc: 'Stok Akhir (m³)' },
    ]},
  ],
}

// ── Template presets - data benih saat "Buat Template" ───────
const _PRESETS = [
  {
    id: 'lampiran_bapb',
    label: 'Lampiran BAPB (9 kolom)',
    cols: 9,
    data: [
      ['DAFTAR KAYU BULAT - BATANG PER BATANG','','','','','','','',''],
      ['Lampiran Berita Acara No. {{ nomor_ba }}','','','','','','','',''],
      ['{{ tanggal_ba }} - TPK: {{ nama_tpk }}','','','','','','','',''],
      ['','','','','','','','',''],
      ['No.','ID Barcode','Jenis Kayu','Panjang (m)','Ø Pangkal (cm)','Ø Ujung (cm)','Ø Rata (cm)','Volume (m³)','Keterangan'],
    ],
    meta: [
      [_MH({size:12}),_MH(),_MH(),_MH(),_MH(),_MH(),_MH(),_MH(),_MH()],
      [_MH({size:10}),_MH(),_MH(),_MH(),_MH(),_MH(),_MH(),_MH(),_MH()],
      [_ML({a:'center'}),_ML(),_ML(),_ML(),_ML(),_ML(),_ML(),_ML(),_ML()],
      Array(9).fill(_mk()),
      [_MS(),_MS(),_MS(),_MS(),_MS(),_MS(),_MS(),_MS(),_MS()],
    ],
    widths: {0:36,1:130,2:90,3:72,4:72,5:72,6:72,7:72,8:110},
  },
  {
    id: 'rekap_penjualan',
    label: 'Rekap Penjualan (header)',
    cols: 5,
    data: [
      ['PT. ITCI KARTIKA UTAMA - TPK HUTAN KM 88','','','',''],
      ['REKAPITULASI PENJUALAN KAYU BULAT','','','',''],
      ['Customer :  {{ nama_pembeli }}','','','',''],
      ['Tujuan  :  {{ tujuan_skshhk }}','','','',''],
      ['Periode :  {{ tgl_dari }} s/d {{ tgl_ke }}','','','',''],
      ['No.','Tanggal','No. SKSHHK','No. DKB','Kel. Jenis'],
    ],
    meta: [
      [_MH({size:12}),_MH(),_MH(),_MH(),_MH()],
      [_MH({size:11}),_MH(),_MH(),_MH(),_MH()],
      [_MH({a:'left',size:9}),_MH(),_MH(),_MH(),_MH()],
      [_MH({a:'left',size:9}),_MH(),_MH(),_MH(),_MH()],
      [_MH({a:'left',size:9}),_MH(),_MH(),_MH(),_MH()],
      [_MS(),_MS(),_MS(),_MS(),_MS()],
    ],
    widths: {0:36,1:75,2:120,3:160,4:80},
  },
  {
    id: 'lmkb_header',
    label: 'LMKB (header 4 baris)',
    cols: 4,
    data: [
      ['LAPORAN MUTASI KAYU BULAT (LMKB)','','',''],
      ['Bulan : {{ bulan }} Tahun {{ tahun }}','','',''],
      ['Lokasi  : {{ nama_tpk }}','','',''],
      ['No. Urut : {{ no_urut }}','','',''],
    ],
    meta: [
      [_MH({size:12}),_MH(),_MH(),_MH()],
      [_MH({size:10}),_MH(),_MH(),_MH()],
      [_MH({a:'left',size:10}),_MH(),_MH(),_MH()],
      [_MH({a:'left',size:10}),_MH(),_MH(),_MH()],
    ],
    widths: {0:130,1:100,2:100,3:100},
  },
  {
    id: 'blank',
    label: 'Kosong (10×20)',
    cols: 10,
    data: Array(20).fill(null).map(() => Array(10).fill('')),
    meta: Array(20).fill(null).map(() => Array(10).fill(_mk())),
    widths: {},
  },
]

// ── Border style labels ──────────────────────────────────────
// 1=thin, 2=medium, 3=thick, 4=double, 5=dashed, 6=dotted
const _BORDER_STYLES = [
  { v:1, label:'Tipis',   css:'1px solid #333' },
  { v:2, label:'Medium',  css:'2px solid #333' },
  { v:3, label:'Tebal',   css:'3px solid #333' },
  { v:4, label:'Ganda',   css:'2px double #333' },
  { v:5, label:'Putus',   css:'1px dashed #333' },
  { v:6, label:'Titik',   css:'1px dotted #333' },
]

// ── Helpers ──────────────────────────────────────────────────
function _getVarsForFile(fileKey: any) {
  if (!fileKey) return []
  const k = fileKey.toLowerCase()
  if (k.includes('lampiran_bapb'))   return _TEMPLATE_VARS.lampiran_bapb
  if (k.includes('rekap_penjualan')) return _TEMPLATE_VARS.rekap_penjualan
  if (k.includes('lmkb'))            return _TEMPLATE_VARS.lmkb
  return []
}

function _colLetter(ci: number) {
  let s = '', n = ci + 1
  while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26) }
  return s
}
function _cellAddr(r: any, c: any) { return `${_colLetter(c)}${r + 1}` }

function _parseCellVal(xlCell: any) {
  if (!xlCell) return ''
  if (xlCell.f) return `=${xlCell.f}`
  return (xlCell.v !== undefined && xlCell.v !== null) ? String(xlCell.v) : ''
}

function _parseBorderVal(style: any) {
  if (!style) return 0
  if (style === 'thick')  return 3
  if (style === 'medium') return 2
  if (style === 'double') return 4
  if (style === 'dashed' || style === 'mediumDashed') return 5
  if (style === 'dotted') return 6
  return 1  // thin / hair / etc.
}

function _parseCellStyle(xlCell: any) {
  const s = xlCell?.s || {}
  const fgRgb = s?.fill?.fgColor?.rgb || ''
  const fcRgb = s?.font?.color?.rgb   || '000000'
  // Read border color from any side (all sides use same color in our model)
  const bcRgb = s?.border?.left?.color?.rgb
    || s?.border?.top?.color?.rgb
    || s?.border?.right?.color?.rgb
    || s?.border?.bottom?.color?.rgb
    || 'FF000000'
  return {
    b:      !!(s?.font?.bold),
    i:      !!(s?.font?.italic),
    a:      s?.alignment?.horizontal || 'left',
    va:     s?.alignment?.vertical   || 'center',
    wt:     !!(s?.alignment?.wrapText),
    bg:     (fgRgb && fgRgb !== 'FFFFFFFF' && fgRgb !== '00000000') ? fgRgb.slice(-6) : '',
    fc:     (fcRgb && fcRgb !== '00000000') ? fcRgb.slice(-6) : '000000',
    font:   s?.font?.name  || 'Calibri',
    size:   s?.font?.sz    || 10,
    bl:     _parseBorderVal(s?.border?.left?.style),
    br:     _parseBorderVal(s?.border?.right?.style),
    bt:     _parseBorderVal(s?.border?.top?.style),
    bb:     _parseBorderVal(s?.border?.bottom?.style),
    bc:     bcRgb.slice(-6) || '000000',
    numfmt: xlCell?.z || s?.numFmt || '',
  }
}

function _buildXlsxStyle(m: any) {
  if (!m) return {}
  const bmap: Record<number, string>  = {1:'thin', 2:'medium', 3:'thick', 4:'double', 5:'dashed', 6:'dotted'}
  const argb  = (hex: any) => ('FF' + (hex||'000000').replace('#','').slice(-6).toUpperCase())
  const bcRgb = argb(m.bc || '000000')
  const side  = (v: any) => v ? {style: bmap[v] || 'thin', color:{rgb: bcRgb}} : {style:'none'}
  const s: Rec = {
    font:      { name: m.font||'Calibri', bold:!!m.b, italic:!!m.i, sz: m.size||10,
                 color: { rgb: argb(m.fc||'000000') } },
    alignment: { horizontal: m.a||'left', vertical: m.va||'center', wrapText: !!m.wt },
  }
  if (m.bg) s.fill = { patternType:'solid', fgColor:{ rgb: argb(m.bg) } }
  if (m.bl||m.br||m.bt||m.bb)
    s.border = { left:side(m.bl), right:side(m.br), top:side(m.bt), bottom:side(m.bb) }
  if (m.numfmt) s.numFmt = m.numfmt
  return s
}

// ── Variable list additions ──────────────────────────────────
// tambah variabel nomor urut / no_ba ke template vars
const _EXTRA_VARS_BAPB = [
  { name: 'no_urut',           desc: 'Nomor urut BA saja (125, 126…)' },
  { name: 'no_ba',             desc: 'No. BA lengkap dari database' },
  { name: 'tahun_ba',          desc: 'Tahun BA (2026)' },
  { name: 'bulan_ba',          desc: 'Bulan BA (April)' },
  { name: 'tanggal_ddmm',      desc: 'Tanggal BA format DDMM (0804)' },
  { name: 'tanggal_ddmm_yyyy', desc: 'Tanggal BA format DDMM/YYYY (0804/2026)' },
]

function _cellBorderCss(m: any) {
  const bc = m?.bc ? '#'+m.bc : '#000000'
  const bmap = (v: any) => {
    if (!v) return '1px solid #e2e8f0'
    if (v === 1) return `1px solid ${bc}`
    if (v === 2) return `2px solid ${bc}`
    if (v === 3) return `3px solid ${bc}`
    if (v === 4) return `2px double ${bc}`
    if (v === 5) return `1px dashed ${bc}`
    if (v === 6) return `1px dotted ${bc}`
    return `1px solid ${bc}`
  }
  return {
    borderLeft:   bmap(m?.bl||0),
    borderRight:  bmap(m?.br||0),
    borderTop:    bmap(m?.bt||0),
    borderBottom: bmap(m?.bb||0),
  }
}

export function ExcelEditorModal({ file, onClose, onSaved }: { file: any; onClose: (...args: any[]) => any; onSaved: (...args: any[]) => any }) {
  // sheets: [{name, data, meta, widths, merges:[{r1,c1,r2,c2}]}]
  const [sheets, setSheets]             = useState<Rec[]>([])
  const [activeSheet, setActive]        = useState(0)
  const [loading, setLoading]           = useState(true)
  const [saving, setSaving]             = useState(false)
  const [error, setError]               = useState<string | null>(null)
  const [isDirty, setIsDirty]           = useState(false)
  const [savedOk, setSavedOk]           = useState(false)
  const [selCell, setSelCell]           = useState<Rec | null>(null)   // {r,c} anchor
  const [selEnd,  setSelEnd]            = useState<Rec | null>(null)   // {r,c} end of range (null = single)
  const [formulaVal, setFormulaVal]     = useState('')
  const [colWidths, setColWidths]       = useState<Rec>({})
  const [showVarPanel,      setShowVarPanel]      = useState(true)
  const [showBorderMenu,    setShowBorderMenu]    = useState(false)
  const [showTemplateMenu,  setShowTemplateMenu]  = useState(false)
  const [showFmtPanel,      setShowFmtPanel]      = useState(false)
  const [borderStyle,       setBorderStyle]       = useState(1)   // 1=thin…6=dotted
  const [borderColor,       setBorderColor]       = useState('000000')
  const wbRef      = useRef<XLSX.WorkBook | null>(null)
  const dragRef    = useRef<{ ci: number; startX: number; startW: number } | null>(null)
  const dragSelRef = useRef<{ r: number; c: number } | null>(null)   // for range-drag selection
  const loadedRef  = useRef(false)  // tracks whether initial load is done

  const vars = _getVarsForFile(file.key)

  // ── Load file ────────────────────────────────────────────
  useEffect(() => {
    const load = async () => {
      setLoading(true); setError(null)
      try {
        if (file.ada) {
          const encoded = file.key.replace('/', '__')
          // Add timestamp to bypass browser/proxy cache so we always get the latest version
          const res = await api.get(`/template/files/${encoded}/download`, {
            responseType: 'arraybuffer',
            params: { _t: Date.now() },
          })
          const wb  = XLSX.read(res.data, { type: 'array', cellStyles: true, cellNF: true, cellFormula: true })
          wbRef.current = wb
          const parsed = wb.SheetNames.map(name => {
            const ws  = wb.Sheets[name]
            const ref = XLSX.utils.decode_range(ws['!ref'] || 'A1:J20')
            const data = [], meta = []
            for (let r = 0; r <= ref.e.r; r++) {
              const dr = [], mr = []
              for (let c = 0; c <= ref.e.c; c++) {
                const xl = ws[XLSX.utils.encode_cell({ r, c })]
                dr.push(_parseCellVal(xl))
                mr.push(_parseCellStyle(xl))
              }
              data.push(dr); meta.push(mr)
            }
            const widths: Rec = {}
            ;(ws['!cols'] || []).forEach((col, ci) => {
              if (col?.wch) widths[ci] = Math.max(50, col.wch * 7.5)
              else if (col?.wpx) widths[ci] = Math.max(50, col.wpx)
            })
            // Load merged cells
            const merges = (ws['!merges'] || []).map(m => ({
              r1: m.s.r, c1: m.s.c, r2: m.e.r, c2: m.e.c
            }))
            return { name, data, meta, widths, merges }
          })
          setSheets(parsed)
          if (parsed[0]) setColWidths(parsed[0].widths || {})
        } else {
          setSheets([{ name: 'Sheet1',
            data: Array(20).fill(null).map(() => Array(10).fill('')),
            meta: Array(20).fill(null).map(() => Array(10).fill({..._DM})),
            widths: {}, merges: [] }])
          wbRef.current = null
        }
      } catch (e) {
        setError('Gagal memuat berkas template: ' + (e.message || e))
      } finally {
        setLoading(false)
        // Tandai bahwa load awal sudah selesai - perubahan sheets setelah ini dianggap user edit
        setTimeout(() => { loadedRef.current = true }, 0)
      }
    }
    loadedRef.current = false
    setIsDirty(false)
    load()
  }, [file.key, file.ada])

  // Tandai dirty ketika sheets berubah setelah load awal selesai
  useEffect(() => {
    if (loadedRef.current) { setIsDirty(true); setSavedOk(false) }
  }, [sheets])

  const cur     = sheets[activeSheet] || { name:'Sheet1', data:[], meta:[], widths:{}, merges:[] }
  const numCols = (cur.data[0] || []).length || 10

  const handleSetActive = (i: number) => {
    setActive(i); setSelCell(null); setSelEnd(null); setFormulaVal('')
    if (sheets[i]) setColWidths(sheets[i].widths || {})
  }

  // ── Cell helpers ─────────────────────────────────────────
  const getCell     = (r: any, c: any) => (cur.data[r] || [])[c] ?? ''
  const getCellMeta = (r: any, c: any) => (cur.meta[r] || [])[c] || {..._DM}
  const selMeta     = selCell ? getCellMeta(selCell.r, selCell.c) : {..._DM}

  // ── Merge helpers ─────────────────────────────────────────
  const curMerges = cur.merges || []

  // Dapatkan info merge jika r,c adalah top-left dari sebuah merge
  const getMerge = (r: any, c: any) => curMerges.find((m: Rec) => m.r1 === r && m.c1 === c)

  // Cek apakah sel harus disembunyikan (bagian dari merge tapi bukan top-left)
  const isHiddenByMerge = (r: any, c: any) =>
    curMerges.some((m: Rec) => !(r === m.r1 && c === m.c1) && r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2)

  // Dapatkan range seleksi yang dinormalisasi
  const getSelRange = () => {
    if (!selCell) return null
    if (!selEnd)  return { r1: selCell.r, c1: selCell.c, r2: selCell.r, c2: selCell.c }
    return {
      r1: Math.min(selCell.r, selEnd.r), c1: Math.min(selCell.c, selEnd.c),
      r2: Math.max(selCell.r, selEnd.r), c2: Math.max(selCell.c, selEnd.c),
    }
  }

  // Cek apakah sel ada dalam range seleksi
  const isInSelRange = (r: any, c: any) => {
    const rng = getSelRange()
    return rng && r >= rng.r1 && r <= rng.r2 && c >= rng.c1 && c <= rng.c2
  }

  // Label range seleksi untuk formula bar (A1 atau A1:C3)
  const selRangeLabel = () => {
    if (!selCell) return '-'
    if (!selEnd || (selEnd.r === selCell.r && selEnd.c === selCell.c))
      return _cellAddr(selCell.r, selCell.c)
    const rng = getSelRange()
    if (!rng) return '-'
    return `${_cellAddr(rng.r1, rng.c1)}:${_cellAddr(rng.r2, rng.c2)}`
  }

  const updateCell = useCallback((r: any, c: any, val: any) => {
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      const data = s.data.map((row: Rec, ri: number) => ri === r ? row.map((v: any, ci: number) => ci === c ? val : v) : row)
      return { ...s, data }
    }))
  }, [activeSheet])

  const handleCellFocus = (r: any, c: any) => { setSelCell({r,c}); setFormulaVal(getCell(r,c)) }

  const handleFormulaChange = (val: any) => {
    setFormulaVal(val)
    if (selCell) updateCell(selCell.r, selCell.c, val)
  }

  const insertVar = (varName: any) => {
    if (!selCell) return
    const text = `{{ ${varName} }}`
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      const { r, c } = selCell
      return { ...s, data: s.data.map((row: Rec, ri: number) =>
        ri === r ? row.map((v: any, ci: number) => ci === c ? String(v) + text : v) : row) }
    }))
    setFormulaVal(p => p + text)
  }

  // ── Row / col management ──────────────────────────────────
  const addRow = () => setSheets(prev => prev.map((s, i) => {
    if (i !== activeSheet) return s
    const cols = (s.data[0] || []).length || 10
    return { ...s,
      data: [...s.data, Array(cols).fill('')],
      meta: [...s.meta, Array(cols).fill({..._DM})] }
  }))

  const addCol = () => setSheets(prev => prev.map((s, i) => {
    if (i !== activeSheet) return s
    return { ...s,
      data: s.data.map((row: any[]) => [...row, '']),
      meta: s.meta.map((row: Rec[]) => [...row, {..._DM}]) }
  }))

  const deleteRow = (r: any) => {
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      return { ...s,
        data: s.data.filter((_: Rec, ri: number) => ri !== r),
        meta: s.meta.filter((_: Rec, ri: number) => ri !== r) }
    }))
    setSelCell(null)
  }

  // ── Formatting ────────────────────────────────────────────
  // Terapkan ke seluruh range seleksi
  const applyFmt = (patch: any) => {
    const rng = getSelRange()
    if (!rng) return
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      const meta = s.meta.map((row: Rec, ri: number) => row.map((m: Rec, ci: number) =>
        (ri >= rng.r1 && ri <= rng.r2 && ci >= rng.c1 && ci <= rng.c2)
          ? { ...m, ...patch } : m
      ))
      return { ...s, meta }
    }))
  }

  // ── Merge cells ────────────────────────────────────────────
  const mergeCells = () => {
    const rng = getSelRange()
    if (!rng || (rng.r1 === rng.r2 && rng.c1 === rng.c2)) return
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      // Hapus merge yang overlap dengan range baru
      const newMerges = (s.merges || []).filter((m: Rec) =>
        m.r2 < rng.r1 || m.r1 > rng.r2 || m.c2 < rng.c1 || m.c1 > rng.c2
      )
      newMerges.push({ ...rng })
      // Auto-center top-left cell of the merge
      const meta = s.meta.map((row: Rec, ri: number) => row.map((m: Rec, ci: number) => {
        if (ri === rng.r1 && ci === rng.c1) return { ...m, a: 'center', va: 'center' }
        return m
      }))
      return { ...s, merges: newMerges, meta }
    }))
    setSelEnd(null)
  }

  const unmergeCells = () => {
    if (!selCell) return
    const { r, c } = selCell
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      return { ...s, merges: (s.merges || []).filter((m: Rec) =>
        !(r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2)
      )}
    }))
  }

  // Apakah sel aktif adalah bagian dari merge?
  const selInMerge = selCell
    ? curMerges.find((m: Rec) => selCell.r >= m.r1 && selCell.r <= m.r2 && selCell.c >= m.c1 && selCell.c <= m.c2)
    : null

  // Apply border to range using current borderStyle and borderColor
  // mode: 'all' | 'outer' | 'inner' | 'top' | 'bottom' | 'left' | 'right' | 'clear'
  const applyBorderToRange = (mode: string) => {
    const rng = getSelRange()
    if (!rng) return
    const bs = borderStyle
    const bc = borderColor
    setSheets(prev => prev.map((s, si) => {
      if (si !== activeSheet) return s
      const meta = s.meta.map((row: Rec, ri: number) => row.map((m: Rec, ci: number) => {
        if (ri < rng.r1 || ri > rng.r2 || ci < rng.c1 || ci > rng.c2) return m
        const top    = ri === rng.r1, bot  = ri === rng.r2
        const left   = ci === rng.c1, right = ci === rng.c2
        let bt = m.bt, bb = m.bb, bl = m.bl, br = m.br, nbc = m.bc
        if (mode === 'clear') { bt=0; bb=0; bl=0; br=0 }
        else {
          nbc = bc
          if (mode === 'all')    { bt=bs; bb=bs; bl=bs; br=bs }
          if (mode === 'outer')  {
            if (top)   bt=bs; if (bot)   bb=bs
            if (left)  bl=bs; if (right) br=bs
          }
          if (mode === 'inner')  {
            if (!top)   bt=bs; if (!bot)   bb=bs
            if (!left)  bl=bs; if (!right) br=bs
          }
          if (mode === 'top')    { if (top)  bt=bs }
          if (mode === 'bottom') { if (bot)  bb=bs }
          if (mode === 'left')   { if (left) bl=bs }
          if (mode === 'right')  { if (right) br=bs }
          if (mode === 'topbot') { if (top) bt=bs; if (bot) bb=bs }
        }
        return { ...m, bt, bb, bl, br, bc: nbc }
      }))
      return { ...s, meta }
    }))
    setShowBorderMenu(false)
  }

  // Clear all borders on entire sheet
  const clearAllBorders = () => {
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      return { ...s, meta: s.meta.map((row: Rec) => row.map((m: Rec) => ({...m, bl:0,br:0,bt:0,bb:0}))) }
    }))
  }

  // Apply thin borders to all non-empty cells in active sheet
  const applyAutoBorders = () => {
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      const meta = s.meta.map((row: Rec, ri: number) =>
        row.map((m: Rec, ci: number) => {
          const hasContent = String(s.data[ri]?.[ci] ?? '') !== ''
          return hasContent ? {...m, bl:1,br:1,bt:1,bb:1, bc: borderColor} : m
        })
      )
      return { ...s, meta }
    }))
  }

  // Apply a preset template (seed data + meta)
  const applyPreset = (preset: any) => {
    const padRow = (row: any, n: any) => {
      const r = [...row]; while (r.length < n) r.push(''); return r
    }
    const padMeta = (mrow: any, n: any) => {
      const r = [...mrow]; while (r.length < n) r.push({..._DM}); return r
    }
    const maxCols = Math.max(...preset.data.map((r: Rec) => r.length))
    const data = preset.data.map((r: Rec) => padRow(r, maxCols))
    const meta = preset.meta.map((m: Rec) => padMeta(m, maxCols))
    setSheets(prev => prev.map((s, i) => {
      if (i !== activeSheet) return s
      return { ...s, data, meta, widths: preset.widths || {}, merges: preset.merges || [] }
    }))
    setColWidths(preset.widths || {})
    setSelCell(null); setSelEnd(null); setFormulaVal('')
    setShowTemplateMenu(false)
    wbRef.current = null  // treat as new file
  }

  // ── Column resize ─────────────────────────────────────────
  const startResize = (ci: number, e: ReactMouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    dragRef.current = { ci, startX: e.clientX, startW: colWidths[ci] || 100 }
    const onMove = (me: MouseEvent) => {
      if (!dragRef.current) return
      const { ci: dci, startX, startW } = dragRef.current
      setColWidths(prev => ({ ...prev, [dci]: Math.max(40, startW + me.clientX - startX) }))
    }
    const onUp = () => { dragRef.current = null; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp) }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // ── Save ──────────────────────────────────────────────────
  const handleSave = async () => {
    if (loading) return  // jangan simpan saat file masih loading
    if (sheets.length === 0) {
      setError('Template belum selesai dimuat - tunggu sebentar lalu coba lagi')
      return
    }
    setSaving(true); setError(null)
    try {
      // Build workbook via aoa_to_sheet (canonical xlsx-js-style approach)
      // so styles, merges, and column widths are all persisted correctly.
      const wb = XLSX.utils.book_new()

      sheets.forEach(s => {
        const rows = s.data.length
        const cols = s.data[0]?.length || 0

        // Build the AOA - formulas as {f:...} objects
        const aoa = s.data.map((row: Rec) =>
          row.map((v: any) => (typeof v === 'string' && v.startsWith('=')) ? { f: v.slice(1) } : v)
        )
        const ws = XLSX.utils.aoa_to_sheet(aoa)

        // Apply styles to every cell (including empty ones with non-default style)
        for (let ri = 0; ri < rows; ri++) {
          for (let ci = 0; ci < cols; ci++) {
            const addr  = XLSX.utils.encode_cell({ r: ri, c: ci })
            const meta  = (s.meta[ri] || [])[ci] || _DM
            const style = _buildXlsxStyle(meta)

            if (!ws[addr]) {
              // Blank cell - create only if it carries real styling
              const hasStyle = meta.b || meta.i || meta.bg
                || meta.bl || meta.br || meta.bt || meta.bb
                || meta.a !== 'left' || meta.font !== 'Calibri' || meta.size !== 10
                || meta.fc !== '000000' || meta.wt || meta.va !== 'center'
              if (hasStyle) ws[addr] = { t: 's', v: '' }
            }
            if (ws[addr]) ws[addr].s = style
          }
        }

        // Column widths (wch = average character width)
        ws['!cols'] = Array.from({ length: cols }, (_, ci) => {
          const w = colWidths[ci]
          return w ? { wch: Math.max(4, Math.round(w / 7.5)) } : { wch: 10 }
        })
        // Merges
        ws['!merges'] = (s.merges || []).map((m: Rec) => ({ s:{r:m.r1,c:m.c1}, e:{r:m.r2,c:m.c2} }))

        XLSX.utils.book_append_sheet(wb, ws, s.name)
      })

      const buf  = XLSX.write(wb, { bookType:'xlsx', type:'array', cellStyles: true })
      if (!buf || buf.byteLength < 100) throw new Error('Berkas xlsx gagal dibuat (ukuran terlalu kecil)')

      const blob = new Blob([buf], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const fd   = new FormData()
      fd.append('file', blob, file.nama_file)
      const encoded = file.key.replace('/', '__')
      const { data } = await api.post(`/template/files/${encoded}/upload`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000, noSuccessToast: true,
      })
      if (!data.ok) throw new Error(data.error || 'Server menolak berkas')
      setIsDirty(false)
      setSavedOk(true)
      onSaved(data.pesan || 'Template berhasil disimpan')
      // Modal TIDAK ditutup otomatis - user bisa lanjut edit atau tutup sendiri
    } catch (e) {
      const status = e.response?.status
      const msg    = e.response?.data?.error || e.message || 'Error tidak diketahui'
      let detail   = status ? `[HTTP ${status}] ${msg}` : msg
      if (status === 403) detail = `[403] Tidak punya izin - hanya Superadmin yang bisa menyimpan template`
      if (status === 401) detail = `[401] Sesi habis - silakan login ulang`
      console.error('Template save error:', e)
      setError('Gagal menyimpan: ' + detail)
    } finally { setSaving(false) }
  }

  // ── Shared button style ───────────────────────────────────
  const tbBtn = (active: any, disabled: any, extra = {}) => ({
    border: '1px solid var(--c-border)',
    borderRadius: 4,
    padding: '2px 7px',
    fontSize: 11,
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.38 : 1,
    background: active ? '#1d4ed8' : 'var(--c-surface)',
    color: active ? '#fff' : 'var(--c-text)',
    ...extra,
  })

  // ── Render ────────────────────────────────────────────────
  return (
    <ModalShell
      title={`✏ Edit Template: ${file.label}`}
      subtitle={`${file.nama_file} - ${file.ada ? 'Edit & simpan ke server' : 'Berkas baru'}`}
      tipe="xlsx" onClose={onClose} saving={saving} loading={loading} onSave={handleSave}
      isDirty={isDirty} savedOk={savedOk} error={error} onClearError={() => setError(null)}
    >
      {loading ? (
        <div className="flex-1 flex items-center justify-center gap-2">
          <RefreshCw size={18} className="animate-spin" style={{ color:'var(--c-text2)' }} />
          <span className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat template…</span>
        </div>
      ) : (
        <>
          {/* ══ Toolbar Row 1: Baris/Kolom · Format · Font ══ */}
          <div className="flex items-center gap-1 px-3 py-1.5 flex-shrink-0 flex-wrap"
            style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)' }}>

            {/* Row/col ops */}
            <button onClick={addRow} title="Tambah baris"
              className="flex items-center gap-1 px-2 py-1 rounded text-xs"
              style={{ background:'var(--t-biru-bg2)', color:'var(--t-biru-tx2)' }}>
              <Plus size={11}/> Baris
            </button>
            <button onClick={addCol} title="Tambah kolom"
              className="flex items-center gap-1 px-2 py-1 rounded text-xs"
              style={{ background:'var(--t-hijau-bg2)', color:'var(--t-hijau-tx2)' }}>
              <Plus size={11}/> Kolom
            </button>
            {selCell && (
              <button onClick={() => deleteRow(selCell.r)}
                className="flex items-center gap-1 px-2 py-1 rounded text-xs"
                style={{ background:'var(--t-merah-bg2)', color:'var(--t-merah-tx)' }}>
                <Trash2 size={11}/> Hapus Baris {(selCell.r ?? 0) + 1}
              </button>
            )}

            <div style={{ width:1, height:16, background:'var(--c-border)', margin:'0 3px' }}/>

            {/* Bold / Italic */}
            <button onClick={() => applyFmt({b: !selMeta.b})} disabled={!selCell}
              style={tbBtn(selMeta.b, !selCell, {fontWeight:700})}>B</button>
            <button onClick={() => applyFmt({i: !selMeta.i})} disabled={!selCell}
              style={tbBtn(selMeta.i, !selCell, {fontStyle:'italic'})}>I</button>

            <div style={{ width:1, height:16, background:'var(--c-border)', margin:'0 3px' }}/>

            {/* Alignment */}
            {[['left','←'],['center','↔'],['right','→']].map(([al, sym]) => (
              <button key={al} onClick={() => applyFmt({a: al})} disabled={!selCell}
                style={tbBtn(selMeta.a === al, !selCell)}>{sym}</button>
            ))}

            <div style={{ width:1, height:16, background:'var(--c-border)', margin:'0 3px' }}/>

            {/* Font dropdown */}
            <select
              disabled={!selCell}
              value={selMeta.font || 'Calibri'}
              onChange={e => applyFmt({font: e.target.value})}
              title="Pilih font"
              style={{ fontSize:11, padding:'2px 4px', borderRadius:4,
                border:'1px solid var(--c-border)', background:'var(--c-surface)', color:'var(--c-text)',
                opacity: selCell ? 1 : 0.4, maxWidth:110 }}>
              {_FONTS.map(f => <option key={f} value={f}>{f}</option>)}
            </select>

            {/* Font size */}
            <select
              disabled={!selCell}
              value={selMeta.size || 10}
              onChange={e => applyFmt({size: Number(e.target.value)})}
              title="Ukuran font"
              style={{ fontSize:11, padding:'2px 2px', borderRadius:4,
                border:'1px solid var(--c-border)', background:'var(--c-surface)', color:'var(--c-text)',
                opacity: selCell ? 1 : 0.4, width:50 }}>
              {_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>

            {/* Font color */}
            <label title="Warna teks" style={{ display:'flex', alignItems:'center', gap:2,
              border:'1px solid var(--c-border)', borderRadius:4, padding:'2px 6px',
              background:'var(--c-surface)', fontSize:11, cursor:'pointer',
              opacity: selCell ? 1 : 0.4 }}>
              <span style={{ fontWeight:700,
                borderBottom: `2px solid #${selMeta.fc || '000000'}`,
                lineHeight:'12px' }}>A</span>
              <input type="color"
                value={`#${selMeta.fc || '000000'}`}
                onChange={e => selCell && applyFmt({fc: e.target.value.replace('#','')})}
                style={{ width:14, height:12, border:'none', padding:0, cursor:'pointer', background:'transparent' }}/>
            </label>

            {/* Background color */}
            <label title="Warna latar" style={{ display:'flex', alignItems:'center', gap:2,
              border:'1px solid var(--c-border)', borderRadius:4, padding:'2px 6px',
              background:'var(--c-surface)', fontSize:11, cursor:'pointer',
              opacity: selCell ? 1 : 0.4 }}>
              <span style={{ background:`#${selMeta.bg || 'e2e8f0'}`, width:12, height:12,
                borderRadius:2, border:'1px solid var(--t-abu-tx3)', display:'inline-block' }}/>
              <input type="color"
                value={selMeta.bg ? `#${selMeta.bg}` : '#ffffff'}
                onChange={e => selCell && applyFmt({bg: e.target.value.replace('#','')})}
                style={{ width:14, height:12, border:'none', padding:0, cursor:'pointer', background:'transparent' }}/>
            </label>

            <div style={{ width:1, height:16, background:'var(--c-border)', margin:'0 3px' }}/>

            {/* Border dropdown */}
            <div style={{ position:'relative' }}>
              <button
                onClick={() => { setShowBorderMenu(v => !v); setShowTemplateMenu(false) }}
                title="Garis sel"
                style={{ ...tbBtn(false, false), display:'flex', alignItems:'center', gap:4 }}>
                <Table size={11}/> Garis ▾
              </button>
              {showBorderMenu && (
                <div style={{ position:'absolute', top:'100%', left:0, zIndex:50, marginTop:2,
                  background:'var(--c-surface)', border:'1px solid var(--c-border)', borderRadius:6,
                  boxShadow:'0 4px 12px rgba(0,0,0,0.15)', minWidth:260, padding:'10px 12px' }}
                  onClick={e => e.stopPropagation()}>

                  {/* Style garis */}
                  <div className="text-xs font-semibold mb-1" style={{color:'var(--c-text2)'}}>Style Garis:</div>
                  <div className="flex flex-wrap gap-1 mb-2">
                    {_BORDER_STYLES.map(bs => (
                      <button key={bs.v}
                        onClick={() => setBorderStyle(bs.v)}
                        title={bs.label}
                        style={{ border: borderStyle===bs.v ? '2px solid #3b82f6' : '1px solid var(--c-border)',
                          borderRadius:4, padding:'4px 8px', background: borderStyle===bs.v ? 'var(--t-biru-bg2)' : 'var(--c-surface)',
                          cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:2, minWidth:40 }}>
                        <div style={{ width:32, height:0, borderTop: bs.css }}/>
                        <span style={{ fontSize:11, color:'var(--c-text2)' }}>{bs.label}</span>
                      </button>
                    ))}
                  </div>

                  {/* Warna garis */}
                  <div className="flex items-center gap-2 mb-3">
                    <span className="text-xs" style={{color:'var(--c-text2)'}}>Warna:</span>
                    <label style={{ display:'flex', alignItems:'center', gap:4, cursor:'pointer',
                      border:'1px solid var(--c-border)', borderRadius:4, padding:'2px 6px',
                      background:'var(--c-surface)', fontSize:11 }}>
                      <div style={{ width:14, height:14, borderRadius:2, background:`#${borderColor}`,
                        border:'1px solid #ccc' }}/>
                      <input type="color" value={`#${borderColor}`}
                        onChange={e => setBorderColor(e.target.value.replace('#',''))}
                        style={{ width:0, height:0, border:'none', padding:0, opacity:0, position:'absolute' }}/>
                      #{borderColor}
                    </label>
                  </div>

                  {/* Preset garis */}
                  <div className="text-xs font-semibold mb-1" style={{color:'var(--c-text2)'}}>
                    Terapkan ke {selEnd ? 'Range' : 'Sel'} {!selCell && <span style={{color:'var(--t-merah-tx)'}}>(pilih sel dulu)</span>}:
                  </div>
                  <div className="grid gap-1 mb-2" style={{gridTemplateColumns:'repeat(3,1fr)'}}>
                    {[
                      ['all',    '▦ Semua Garis'],
                      ['outer',  '□ Tepi Luar'],
                      ['inner',  '⊞ Dalam'],
                      ['top',    '↑ Atas'],
                      ['bottom', '↓ Bawah'],
                      ['left',   '← Kiri'],
                      ['right',  '→ Kanan'],
                      ['topbot', '↕ Atas+Bawah'],
                      ['clear',  '✕ Hapus Garis'],
                    ].map(([mode, lbl]) => (
                      <button key={mode}
                        onClick={() => applyBorderToRange(mode)}
                        disabled={!selCell}
                        style={{ fontSize:11, padding:'3px 4px', borderRadius:4, cursor: selCell ? 'pointer' : 'default',
                          border:'1px solid var(--c-border)', textAlign:'center',
                          background: mode==='clear' ? (selCell ? 'var(--t-merah-bg)' : 'var(--c-surface)') : 'var(--c-surface)',
                          color: mode==='clear' ? 'var(--t-merah-tx)' : (selCell ? 'var(--c-text)' : 'var(--c-text2)'),
                          opacity: selCell ? 1 : 0.4 }}
                        onMouseEnter={e => { if(selCell) e.currentTarget.style.background = mode==='clear' ? '#fce7e7' : 'var(--c-surface2)' }}
                        onMouseLeave={e => { e.currentTarget.style.background = mode==='clear' ? (selCell ? '#fef2f2' : 'var(--c-surface)') : 'var(--c-surface)' }}>
                        {lbl}
                      </button>
                    ))}
                  </div>

                  <div style={{borderTop:'1px solid var(--c-border)', paddingTop:6, display:'flex', gap:4}}>
                    <button onClick={applyAutoBorders}
                      style={{ flex:1, fontSize:11, padding:'3px 6px', borderRadius:4, cursor:'pointer',
                        border:'1px solid var(--c-border)', background:'var(--t-hijau-bg)', color:'var(--t-hijau-tx4)' }}
                      onMouseEnter={e => e.currentTarget.style.background='#dcfce7'}
                      onMouseLeave={e => e.currentTarget.style.background='#f0fdf4'}>
                      Otomatis (sel berisi data)
                    </button>
                    <button onClick={() => { clearAllBorders(); setShowBorderMenu(false) }}
                      style={{ flex:1, fontSize:11, padding:'3px 6px', borderRadius:4, cursor:'pointer',
                        border:'1px solid var(--t-merah-garis)', background:'var(--t-merah-bg)', color:'var(--t-merah-tx)' }}
                      onMouseEnter={e => e.currentTarget.style.background='#fee2e2'}
                      onMouseLeave={e => e.currentTarget.style.background='#fef2f2'}>
                      Hapus Semua (sheet)
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Merge / Unmerge */}
            <button
              onClick={mergeCells}
              disabled={!selEnd}
              title="Gabungkan sel yang dipilih - pilih range dengan Shift+Klik dulu"
              style={{ ...tbBtn(false, !selEnd), background: selEnd ? 'var(--t-biru-bg2)' : undefined,
                color: selEnd ? 'var(--t-biru-tx2)' : undefined }}>
              ⊞ Gabung
            </button>
            <button
              onClick={unmergeCells}
              disabled={!selInMerge}
              title="Pisahkan sel yang digabung"
              style={tbBtn(false, !selInMerge)}>
              ⊟ Pisah
            </button>

            <div style={{ width:1, height:16, background:'var(--c-border)', margin:'0 3px' }}/>

            {/* Wrap text & V-align */}
            <button onClick={() => applyFmt({ wt: !selMeta.wt })} disabled={!selCell}
              title="Bungkus teks (Wrap Text)"
              style={{ ...tbBtn(!!selMeta.wt, !selCell), fontSize:11 }}>
              ↵ Wrap
            </button>
            {[['top','▲'],['center','■'],['bottom','▼']].map(([va, sym]) => (
              <button key={va} onClick={() => applyFmt({ va })} disabled={!selCell}
                title={`Vertikal: ${va}`}
                style={tbBtn(selMeta.va===va, !selCell)}>{sym}</button>
            ))}

            <div style={{ width:1, height:16, background:'var(--c-border)', margin:'0 3px' }}/>

            {/* Format Sel panel */}
            <div style={{ position:'relative' }}>
              <button
                onClick={() => { setShowFmtPanel(v=>!v); setShowBorderMenu(false); setShowTemplateMenu(false) }}
                style={{ ...tbBtn(showFmtPanel, false) }}>
                ⚙ Format Sel
              </button>
              {showFmtPanel && (
                <div style={{ position:'absolute', top:'100%', left:0, zIndex:50, marginTop:2,
                  background:'var(--c-surface)', border:'1px solid var(--c-border)', borderRadius:6,
                  boxShadow:'0 4px 12px rgba(0,0,0,0.15)', minWidth:230, padding:'8px 12px' }}>
                  <div className="text-xs font-semibold mb-2" style={{ color:'var(--c-text2)' }}>
                    Format Sel {selEnd ? '(ke seluruh range)' : ''}
                  </div>

                  {/* Wrap + Vertical align */}
                  <label className="flex items-center gap-2 mb-1 text-xs cursor-pointer">
                    <input type="checkbox" checked={!!selMeta.wt}
                      onChange={e => applyFmt({ wt: e.target.checked })} disabled={!selCell}/>
                    Wrap Text (Bungkus teks)
                  </label>
                  <div className="flex items-center gap-1 mb-3">
                    <span className="text-xs" style={{ color:'var(--c-text2)', marginRight:2 }}>V-Align:</span>
                    {[['top','▲ Atas'],['center','■ Tengah'],['bottom','▼ Bawah']].map(([v,lbl]) => (
                      <button key={v} onClick={() => applyFmt({ va: v })} disabled={!selCell}
                        style={{ ...tbBtn(selMeta.va===v, !selCell), fontSize:11, padding:'2px 6px' }}>
                        {lbl}
                      </button>
                    ))}
                  </div>

                  {/* Preset format angka */}
                  <div className="text-xs mb-1 font-medium" style={{ color:'var(--c-text2)' }}>Format Angka - Preset:</div>
                  {[
                    ['',           'Umum (General)'],
                    ['@',          'Teks'],
                    ['0',          'Bilangan bulat (125)'],
                    ['0.00',       'Desimal (125.00)'],
                    ['#,##0',      'Ribuan (1.234)'],
                    ['#,##0.00',   'Ribuan desimal (1.234,56)'],
                    ['0.0000',     '4 desimal (0.0000)'],
                    ['0%',         'Persen (%)'],
                    ['DD/MM/YYYY', 'Tanggal (DD/MM/YYYY)'],
                    ['YYYY-MM-DD', 'Tanggal (YYYY-MM-DD)'],
                  ].map(([fmt, lbl]) => (
                    <button key={fmt} onClick={() => applyFmt({ numfmt: fmt })} disabled={!selCell}
                      className="w-full text-left px-2 py-0.5 text-xs rounded"
                      style={{ background: selMeta.numfmt===fmt ? 'var(--t-biru-bg2)' : 'transparent',
                        border:'none', cursor: selCell ? 'pointer' : 'default',
                        color: selCell ? 'var(--c-text)' : 'var(--c-text2)' }}
                      onMouseEnter={e => { if(selCell) e.currentTarget.style.background='var(--c-surface2)' }}
                      onMouseLeave={e => e.currentTarget.style.background = selMeta.numfmt===fmt ? '#dbeafe' : 'transparent'}>
                      {lbl}
                    </button>
                  ))}

                  {/* Custom format */}
                  <div className="text-xs mt-2 mb-1 font-medium" style={{ color:'var(--c-text2)' }}>Format Custom:</div>
                  <div className="flex gap-1">
                    <input
                      id="customFmtInput"
                      defaultValue={selMeta.numfmt || ''}
                      placeholder='contoh: 0.000 atau "m³"'
                      disabled={!selCell}
                      style={{ flex:1, fontSize:11, padding:'3px 6px', borderRadius:4,
                        border:'1px solid var(--c-border)', background:'var(--c-surface)',
                        color:'var(--c-text)', outline:'none',
                        opacity: selCell ? 1 : 0.4 }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          applyFmt({ numfmt: e.currentTarget.value })
                          e.currentTarget.blur()
                        }
                      }}
                    />
                    <button
                      disabled={!selCell}
                      onClick={() => {
                        const v = (document.getElementById('customFmtInput') as HTMLInputElement | null)?.value || ''
                        applyFmt({ numfmt: v })
                      }}
                      style={{ ...tbBtn(false, !selCell), fontSize:11, padding:'2px 8px' }}>
                      OK
                    </button>
                  </div>
                  <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)', opacity:0.7 }}>
                    Enter atau klik OK untuk terapkan
                  </div>
                </div>
              )}
            </div>

            <div style={{ width:1, height:16, background:'var(--c-border)', margin:'0 3px' }}/>

            {/* Buat Template */}
            <div style={{ position:'relative' }}>
              <button
                onClick={() => { setShowTemplateMenu(v => !v); setShowBorderMenu(false) }}
                title="Isi dari template preset"
                style={{ ...tbBtn(false, false), display:'flex', alignItems:'center', gap:4,
                  background:'var(--t-kuning-bg3)', color:'var(--t-oranye-tx)', borderColor:'var(--t-kuning-garis2)' }}>
                Buat Template ▾
              </button>
              {showTemplateMenu && (
                <div style={{ position:'absolute', top:'100%', left:0, zIndex:50, marginTop:2,
                  background:'var(--c-surface)', border:'1px solid var(--c-border)', borderRadius:6,
                  boxShadow:'0 4px 12px rgba(0,0,0,0.15)', minWidth:220, padding:'4px 0' }}>
                  <div className="px-3 py-1 text-xs font-semibold"
                    style={{ color:'var(--c-text2)', borderBottom:'1px solid var(--c-border)', marginBottom:2 }}>
                    Pilih template dasar
                  </div>
                  {_PRESETS.map(p => (
                    <button key={p.id}
                      onClick={() => applyPreset(p)}
                      className="w-full text-left px-3 py-2 text-xs"
                      style={{ background:'transparent', border:'none', cursor:'pointer', color:'var(--c-text)' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--c-surface2)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                      <div className="font-medium">{p.label}</div>
                      <div style={{ color:'var(--c-text2)', fontSize:11 }}>{p.cols} kolom · {p.data.length} baris header</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1"/>

            {/* Variable panel toggle */}
            {vars.length > 0 && (
              <button onClick={() => setShowVarPanel(v => !v)}
                style={{ ...tbBtn(showVarPanel, false),
                  background: showVarPanel ? '#065f46' : 'var(--c-surface)',
                  color: showVarPanel ? '#fff' : 'var(--c-text2)',
                  display:'flex', alignItems:'center', gap:4 }}>
                <Code size={11}/> {showVarPanel ? 'Sembunyikan' : '{{ Variabel }}'}
              </button>
            )}
          </div>

          {/* ══ Formula bar ══ */}
          <div className="flex items-center gap-2 px-3 py-1 flex-shrink-0"
            style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)' }}
            onClick={() => { setShowBorderMenu(false); setShowTemplateMenu(false) }}>
            <span className="text-xs font-mono flex-shrink-0 px-2 py-0.5 rounded"
              style={{ background:'var(--c-surface)', border:'1px solid var(--c-border)',
                color: selEnd ? 'var(--t-biru-tx2)' : 'var(--c-text2)', minWidth:60, textAlign:'center' }}>
              {selRangeLabel()}
            </span>
            <span className="text-xs flex-shrink-0 italic" style={{ color:'var(--c-text2)' }}>fx</span>
            <input
              value={formulaVal}
              onChange={e => handleFormulaChange(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
              placeholder={selCell ? 'Nilai atau formula (=SUM(A1:A10)…)' : 'Pilih sel untuk mengedit…'}
              disabled={!selCell}
              style={{ flex:1, border:'1px solid var(--c-border)', borderRadius:4,
                padding:'2px 8px', fontSize:12, fontFamily:'monospace',
                background: selCell ? 'var(--c-surface)' : 'var(--c-surface2)',
                color:'var(--c-text)', outline:'none' }}
            />
          </div>

          {/* ══ Sheet tabs ══ */}
          {sheets.length > 1 && (
            <div className="flex gap-1 px-3 pt-1 flex-shrink-0"
              style={{ borderBottom:'1px solid var(--c-border)' }}>
              {sheets.map((s, i) => (
                <button key={i} onClick={() => handleSetActive(i)}
                  className="px-3 py-1 text-xs rounded-t font-medium"
                  style={{ background: i === activeSheet ? '#065f46' : 'var(--c-surface2)',
                    color: i === activeSheet ? '#fff' : 'var(--c-text2)' }}>
                  {s.name}
                </button>
              ))}
            </div>
          )}

          {/* ══ Main: Grid + Variable panel ══ */}
          <div style={{ flex:1, display:'flex', overflow:'hidden', minHeight:0 }}
            onClick={() => { setShowBorderMenu(false); setShowTemplateMenu(false) }}>

            {/* Grid */}
            <div style={{ flex:1, overflow:'auto', minWidth:0 }}>
              <table style={{ borderCollapse:'collapse', tableLayout:'fixed' }}>
                <thead>
                  <tr>
                    <th style={{ width:36, minWidth:36, position:'sticky', top:0, left:0, zIndex:3,
                      background:'var(--t-abu-bg)', border:'1px solid var(--t-abu-garis2)', fontSize:11, color:'var(--t-abu-tx3)' }}/>
                    {Array.from({ length:numCols }, (_, ci) => (
                      <th key={ci}
                        onClick={e => {
                          // Klik header kolom → pilih seluruh kolom
                          const numRows = cur.data.length
                          if (e.shiftKey && selCell) {
                            setSelEnd({r: numRows - 1, c: ci})
                            if (!selEnd) setSelCell({r:0, c: ci})
                          } else {
                            setSelCell({r:0, c:ci})
                            setSelEnd({r: numRows - 1, c:ci})
                          }
                        }}
                        style={{ position:'sticky', top:0, zIndex:2,
                          width: colWidths[ci] || 100,
                          background: isInSelRange(0, ci) ? 'var(--t-biru-bg2)' : 'var(--t-abu-bg)',
                          border:'1px solid #e2e8f0',
                          fontSize:11, color:'var(--t-abu-tx)', fontWeight:600,
                          padding:'2px 0', textAlign:'center', userSelect:'none', cursor:'pointer' }}>
                        <div style={{ position:'relative', display:'flex', alignItems:'center', justifyContent:'center' }}>
                          {_colLetter(ci)}
                          <div onMouseDown={e => startResize(ci, e)}
                            style={{ position:'absolute', right:0, top:0, bottom:0, width:6, cursor:'col-resize' }}/>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cur.data.map((row: Rec, ri: number) => (
                    <tr key={ri}>
                      {/* Row number - klik untuk pilih seluruh baris */}
                      <td
                        onClick={e => {
                          const newSel = {r:ri, c:0}
                          const newEnd = {r:ri, c:numCols-1}
                          if (e.shiftKey && selCell) { setSelEnd({r:ri, c:selEnd?.c ?? selCell.c}) }
                          else { setSelCell(newSel); setSelEnd(newEnd) }
                        }}
                        style={{ width:36, minWidth:36, textAlign:'center', fontSize:11,
                          color:'var(--t-abu-tx3)', border:'1px solid #e2e8f0', userSelect:'none',
                          cursor:'pointer', padding:'1px',
                          background: isInSelRange(ri, 0) ? 'var(--t-biru-bg2)' : (selCell?.r === ri ? 'var(--t-hijau-bg2)' : '#f8fafc'),
                          position:'sticky', left:0, zIndex:1 }}>
                        {ri + 1}
                      </td>
                      {row.map((cellVal: Rec, ci: number) => {
                        // Sembunyikan sel yang tertutupi merge
                        if (isHiddenByMerge(ri, ci)) return null

                        const merge  = getMerge(ri, ci)
                        const colSpan = merge ? merge.c2 - merge.c1 + 1 : 1
                        const rowSpan = merge ? merge.r2 - merge.r1 + 1 : 1
                        const m      = getCellMeta(ri, ci)
                        const isSel  = selCell?.r === ri && selCell?.c === ci
                        const inRng  = isInSelRange(ri, ci)
                        const bs     = _cellBorderCss(m)
                        return (
                          <td key={ci}
                            colSpan={colSpan}
                            rowSpan={rowSpan}
                            onMouseDown={e => {
                              // Shift+Click → extend range
                              if (e.shiftKey && selCell) {
                                e.preventDefault()
                                setSelEnd({r:ri, c:ci})
                              } else {
                                // Start potential drag selection
                                dragSelRef.current = {r:ri, c:ci}
                              }
                            }}
                            onMouseEnter={e => {
                              if (e.buttons === 1 && dragSelRef.current) {
                                // Drag: update selEnd
                                if (!selEnd && (ri !== dragSelRef.current.r || ci !== dragSelRef.current.c)) {
                                  setSelCell(dragSelRef.current)
                                }
                                setSelEnd({r:ri, c:ci})
                              }
                            }}
                            onMouseUp={() => { dragSelRef.current = null }}
                            style={{
                              ...bs,
                              outline:       isSel ? '2px solid #059669' : (inRng && !isSel ? '1px solid #3b82f6' : 'none'),
                              outlineOffset: '-1px',
                              background: isSel ? '#ecfdf5' : (inRng ? 'rgba(219,234,254,0.5)' : (m.bg ? `#${m.bg}` : '#fff')),
                              padding:    0,
                              width:      colWidths[ci] || 100,
                              verticalAlign: m.va || 'middle',
                            }}>
                            <input
                              type="text"
                              value={typeof cellVal === 'object' ? JSON.stringify(cellVal) : String(cellVal ?? '')}
                              onChange={e => {
                                updateCell(ri, ci, e.target.value)
                                if (selCell?.r === ri && selCell?.c === ci) setFormulaVal(e.target.value)
                              }}
                              onFocus={() => handleCellFocus(ri, ci)}
                              onClick={e => {
                                // Single click: clear range selection
                                if (!e.shiftKey) { setSelEnd(null) }
                              }}
                              style={{
                                width:'100%', border:'none', outline:'none',
                                padding:'3px 5px', background:'transparent',
                                fontFamily: m.font || 'Calibri',
                                fontSize:   (m.size || 10) + 'px',
                                fontWeight: m.b ? 700 : 400,
                                fontStyle:  m.i ? 'italic' : 'normal',
                                textAlign:  m.a || 'left',
                                color:      m.fc ? `#${m.fc}` : 'var(--c-text)',
                                whiteSpace: m.wt ? 'pre-wrap' : 'nowrap',
                              }}
                            />
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Variable Panel */}
            {showVarPanel && vars.length > 0 && (
              <div style={{ width:230, flexShrink:0, borderLeft:'1px solid var(--c-border)',
                background:'var(--c-surface2)', display:'flex', flexDirection:'column', overflow:'hidden' }}>
                <div className="px-3 py-2 text-xs font-semibold flex-shrink-0"
                  style={{ background:'#065f46', color:'#fff' }}>
                  Variabel Template
                </div>
                <div className="px-3 py-1.5 text-xs flex-shrink-0"
                  style={{ background:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)', borderBottom:'1px solid #bbf7d0' }}>
                  Klik variabel → sisipkan ke sel aktif
                </div>
                <div style={{ flex:1, overflowY:'auto' }}>
                  {vars.map(group => (
                    <div key={group.group}>
                      <div className="px-3 py-1.5 text-xs font-semibold"
                        style={{ background:'var(--c-surface)', color:'#065f46',
                          borderTop:'1px solid var(--c-border)', borderBottom:'1px solid var(--c-border)' }}>
                        {group.group}
                      </div>
                      {group.items.map(item => (
                        <div key={item.name}
                          onClick={() => insertVar(item.name)}
                          title={`Sisipkan {{ ${item.name} }}`}
                          style={{ padding:'6px 12px', cursor:'pointer', borderBottom:'1px solid var(--c-border)' }}
                          onMouseEnter={e => e.currentTarget.style.background='#f0fdf4'}
                          onMouseLeave={e => e.currentTarget.style.background='transparent'}>
                          <div style={{ fontFamily:'monospace', fontSize:11, color:'#065f46',
                            background:'var(--t-hijau-bg2)', display:'inline-block',
                            padding:'1px 6px', borderRadius:3, marginBottom:2 }}>
                            {`{{ ${item.name} }}`}
                          </div>
                          <div className="text-xs" style={{ color:'var(--c-text2)' }}>{item.desc}</div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </ModalShell>
  )
}

// ═══════════════════════════════════════════════════════════
// WORD EDITOR MODAL  (TipTap rich text editor)
// ═══════════════════════════════════════════════════════════

const tiptapCss = `
.tiptap-editor {
  outline: none;
  min-height: 400px;
  padding: 24px 32px;
  font-family: 'Times New Roman', Times, serif;
  font-size: 14px;
  line-height: 1.7;
  color: #1e293b;
}
.tiptap-editor h1 { font-size: 20px; font-weight: 700; margin: 16px 0 8px; }
.tiptap-editor h2 { font-size: 16px; font-weight: 700; margin: 12px 0 6px; }
.tiptap-editor h3 { font-size: 14px; font-weight: 700; margin: 10px 0 4px; }
.tiptap-editor p  { margin: 4px 0; }
.tiptap-editor table {
  border-collapse: collapse;
  width: 100%;
  margin: 12px 0;
}
.tiptap-editor td, .tiptap-editor th {
  border: 1px solid #94a3b8;
  padding: 4px 8px;
  min-width: 40px;
  vertical-align: top;
}
.tiptap-editor th { background: #f1f5f9; font-weight: 700; }
.tiptap-editor ul, .tiptap-editor ol { padding-left: 24px; margin: 6px 0; }
.tiptap-editor li { margin: 2px 0; }
.tiptap-editor blockquote {
  border-left: 3px solid #94a3b8;
  padding-left: 12px;
  color: #64748b;
  margin: 8px 0;
}
.tiptap-editor code {
  background: #f1f5f9;
  padding: 1px 4px;
  border-radius: 3px;
  font-family: monospace;
  font-size: 12px;
  color: #b45309;
}
.tiptap-editor mark {
  background: #fef9c3;
  padding: 1px 2px;
  border-radius: 2px;
}
.ProseMirror-selectednode { outline: 2px solid #3b82f6; }
`

function TipTapToolbar({ editor }: { editor: any }) {
  if (!editor) return null

  const btn = (active: any, onClick: any, title: any, children: any) => (
    <button
      title={title}
      onClick={onClick}
      className="p-1.5 rounded text-xs"
      style={{
        background: active ? 'var(--c-accent)' : 'var(--c-surface2)',
        color: active ? '#fff' : 'var(--c-text)',
        border: 'none',
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  )

  return (
    <div className="flex flex-wrap items-center gap-1 px-4 py-2 flex-shrink-0"
      style={{ background: 'var(--c-surface2)', borderBottom: '1px solid var(--c-border)' }}>

      {/* Heading */}
      <select
        value={
          editor.isActive('heading', { level: 1 }) ? '1' :
          editor.isActive('heading', { level: 2 }) ? '2' :
          editor.isActive('heading', { level: 3 }) ? '3' : '0'
        }
        onChange={e => {
          const v = parseInt(e.target.value)
          if (v === 0) editor.chain().focus().setParagraph().run()
          else editor.chain().focus().toggleHeading({ level: v }).run()
        }}
        style={{ fontSize: 11, padding: '2px 6px', borderRadius: 4,
          border: '1px solid var(--c-border)', background: 'var(--c-surface)', color: 'var(--c-text)' }}>
        <option value="0">Paragraf</option>
        <option value="1">Heading 1</option>
        <option value="2">Heading 2</option>
        <option value="3">Heading 3</option>
      </select>

      <div style={{ width: 1, height: 20, background: 'var(--c-border)' }} />

      {btn(editor.isActive('bold'),      () => editor.chain().focus().toggleBold().run(),      'Bold',      <Bold size={13}/>)}
      {btn(editor.isActive('italic'),    () => editor.chain().focus().toggleItalic().run(),    'Italic',    <Italic size={13}/>)}
      {btn(editor.isActive('strike'),    () => editor.chain().focus().toggleStrike().run(),    'Strikethrough', <Minus size={13}/>)}
      {btn(editor.isActive('highlight'), () => editor.chain().focus().toggleHighlight().run(), 'Highlight', <span style={{fontSize:11,fontWeight:'bold'}}>H</span>)}
      {btn(editor.isActive('code'),      () => editor.chain().focus().toggleCode().run(),      'Code',      <Code size={13}/>)}

      <div style={{ width: 1, height: 20, background: 'var(--c-border)' }} />

      {btn(editor.isActive('bulletList'),  () => editor.chain().focus().toggleBulletList().run(),  'Bullet List',   <List size={13}/>)}
      {btn(editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run(), 'Ordered List',  <ListOrdered size={13}/>)}
      {btn(editor.isActive('blockquote'),  () => editor.chain().focus().toggleBlockquote().run(),  'Blockquote',    <AlignLeft size={13}/>)}

      <div style={{ width: 1, height: 20, background: 'var(--c-border)' }} />

      {/* Table buttons */}
      <button
        title="Sisipkan tabel"
        onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
        className="flex items-center gap-1 px-2 py-1 rounded text-xs"
        style={{ background: 'var(--t-biru-bg2)', color: 'var(--t-biru-tx2)' }}>
        <Table size={12} /> Tabel
      </button>
      {editor.isActive('table') && (
        <>
          <button onClick={() => editor.chain().focus().addRowAfter().run()}
            className="px-1.5 py-1 rounded text-xs"
            style={{ background: 'var(--t-hijau-bg2)', color: 'var(--t-hijau-tx2)' }} title="Tambah baris">+ Baris</button>
          <button onClick={() => editor.chain().focus().addColumnAfter().run()}
            className="px-1.5 py-1 rounded text-xs"
            style={{ background: 'var(--t-hijau-bg2)', color: 'var(--t-hijau-tx2)' }} title="Tambah kolom">+ Kolom</button>
          <button onClick={() => editor.chain().focus().deleteRow().run()}
            className="px-1.5 py-1 rounded text-xs"
            style={{ background: 'var(--t-merah-bg2)', color: 'var(--t-merah-tx)' }} title="Hapus baris">- Baris</button>
          <button onClick={() => editor.chain().focus().deleteColumn().run()}
            className="px-1.5 py-1 rounded text-xs"
            style={{ background: 'var(--t-merah-bg2)', color: 'var(--t-merah-tx)' }} title="Hapus kolom">- Kolom</button>
          <button onClick={() => editor.chain().focus().deleteTable().run()}
            className="px-1.5 py-1 rounded text-xs"
            style={{ background: 'var(--t-merah-bg2)', color: 'var(--t-merah-tx)' }} title="Hapus tabel"><Trash2 size={11}/></button>
        </>
      )}

      <div className="flex-1" />

      {/* Color picker */}
      <label title="Warna teks" className="flex items-center gap-1 px-2 py-1 rounded text-xs cursor-pointer"
        style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)' }}>
        <span style={{ fontSize: 11 }}>A</span>
        <input type="color" style={{ width: 18, height: 14, border: 'none', padding: 0, cursor: 'pointer', background: 'none' }}
          onChange={e => editor.chain().focus().setColor(e.target.value).run()} />
      </label>
    </div>
  )
}

export function WordEditorModal({ file, onClose, onSaved }: { file: any; onClose: (...args: any[]) => any; onSaved: (...args: any[]) => any }) {
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [error,   setError]   = useState<string | null>(null)
  const [isDirty, setIsDirty] = useState(false)
  const [savedOk, setSavedOk] = useState(false)
  const [rawMode, setRawMode] = useState(false)
  const [rawHtml, setRawHtml] = useState('')
  const loadedRef = useRef(false)

  const editor = useEditor({
    extensions: [
      StarterKit,
      TableExt.configure({ resizable: false }),
      TableRow,
      TableCell,
      TableHeader,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
    ],
    content: '',
    editorProps: {
      attributes: { class: 'tiptap-editor' },
    },
    onUpdate: () => {
      // Tandai dirty hanya setelah load awal selesai
      if (loadedRef.current) { setIsDirty(true); setSavedOk(false) }
    },
  })

  // ── Load template HTML from server ──────────────────────
  useEffect(() => {
    const load = async () => {
      loadedRef.current = false
      setIsDirty(false)
      setLoading(true)
      setError(null)
      try {
        const encoded = file.key.replace('/', '__')
        const { data } = await api.get(`/template/files/${encoded}/read-html`)
        const html = data.html || ''
        if (editor) {
          editor.commands.setContent(html || _defaultWordContent(file))
          setRawHtml(editor.getHTML())
        }
      } catch (e) {
        if (editor) editor.commands.setContent(_defaultWordContent(file))
        setError('Gagal memuat template dari server. Anda bisa mulai dari konten default.')
      } finally {
        setLoading(false)
        // Perubahan editor setelah ini dianggap user edit
        setTimeout(() => { loadedRef.current = true }, 0)
      }
    }
    if (editor) load()
  }, [editor, file.key]) // eslint-disable-line react-hooks/exhaustive-deps -- file baru = file.key berubah

  const handleSave = async () => {
    if (!editor) return
    setSaving(true)
    setError(null)
    try {
      const html = rawMode ? rawHtml : editor.getHTML()
      const encoded = file.key.replace('/', '__')
      const { data } = await api.post(`/template/files/${encoded}/upload-html`, { html })
      setIsDirty(false)
      setSavedOk(true)
      onSaved(data.pesan || 'Template berhasil disimpan')
      // Modal TIDAK ditutup otomatis - user bisa lanjut edit atau tutup sendiri
    } catch (e) {
      const status = e.response?.status
      const msg    = e.response?.data?.error || e.message || 'Error tidak diketahui'
      let detail   = status ? `[HTTP ${status}] ${msg}` : msg
      if (status === 403) detail = `[403] Tidak punya izin - hanya Superadmin yang bisa menyimpan template`
      if (status === 401) detail = `[401] Sesi habis - silakan login ulang`
      setError('Gagal menyimpan: ' + detail)
    } finally {
      setSaving(false)
    }
  }

  const toggleRaw = () => {
    if (!rawMode && editor) setRawHtml(editor.getHTML())
    else if (rawMode && editor) editor.commands.setContent(rawHtml)
    setRawMode(v => !v)
  }

  const handleRawHtmlChange = (val: any) => {
    setRawHtml(val)
    if (loadedRef.current) { setIsDirty(true); setSavedOk(false) }
  }

  return (
    <ModalShell
      title={`✏ Edit Template: ${file.label}`}
      subtitle={`Berkas: ${file.nama_file} - ${file.tipe === 'docx' ? 'Word Document (.docx)' : ''}`}
      tipe="docx"
      onClose={onClose}
      saving={saving}
      loading={loading}
      onSave={handleSave}
      isDirty={isDirty}
      savedOk={savedOk}
      error={error}
      onClearError={() => setError(null)}
    >
      <style>{tiptapCss}</style>

      {/* Variables reference banner */}
      <div className="flex items-start gap-2 mx-4 mt-3 mb-1 flex-shrink-0 p-3 rounded-lg text-xs"
        style={{ background: 'var(--t-kuning-bg)', color: 'var(--t-oranye-tx)', border: '1px solid var(--t-kuning-garis2)' }}>
        <Info size={13} className="flex-shrink-0 mt-0.5" />
        <div>
          <strong>Placeholder variabel:</strong> teks dalam <code>{'{{ kurung ganda }}'}</code> akan diisi otomatis saat mencetak.
          Jangan hapus atau ubah ejaan variabel ini. Anda bebas mengubah teks lain, menambah tabel, paragraf, dan heading.
          <br />
          <em>Contoh: <code>{'{{ no_ba }}'}</code>, <code>{'{{ tanggal_ba }}'}</code>, <code>{'{{ pihak_pertama }}'}</code></em>
        </div>
      </div>

      {/* Toolbar + toggle raw */}
      <div className="flex items-center flex-shrink-0" style={{ borderBottom: '1px solid var(--c-border)' }}>
        <div className="flex-1">
          {!rawMode && <TipTapToolbar editor={editor} />}
        </div>
        <button onClick={toggleRaw}
          className="px-3 py-2 text-xs font-medium flex-shrink-0 mr-2"
          style={{ color: rawMode ? 'var(--c-accent)' : 'var(--c-text2)' }}>
          {rawMode ? '← Kembali ke Editor' : 'Edit HTML ›'}
        </button>
      </div>

      {loading ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-sm" style={{ color: 'var(--c-text2)' }}>
            <RefreshCw size={20} className="animate-spin inline mr-2" />Memuat template…
          </div>
        </div>
      ) : rawMode ? (
        <div className="flex-1 overflow-auto p-4">
          <textarea
            value={rawHtml}
            onChange={e => handleRawHtmlChange(e.target.value)}
            style={{
              width: '100%', height: '100%', minHeight: 400,
              fontFamily: 'monospace', fontSize: 12, padding: 12,
              border: '1px solid var(--c-border)', borderRadius: 6,
              background: 'var(--c-surface2)', color: 'var(--c-text)',
              resize: 'none',
            }}
          />
        </div>
      ) : (
        <div className="flex-1 overflow-auto" style={{ background: '#f8fafc' }}>
          {/* Paper look */}
          <div style={{ maxWidth: 820, margin: '16px auto', background: '#fff',
            boxShadow: '0 1px 8px rgba(0,0,0,0.12)', borderRadius: 2, minHeight: 500 }}>
            <EditorContent editor={editor} />
          </div>
        </div>
      )}
    </ModalShell>
  )
}

// ── Default content for new/empty docx templates ──────────
function _defaultWordContent(file: any) {
  const label = file.label || file.nama_file
  const isBAP = file.key?.includes('bap/BAP_')
  const isRekap = file.key?.includes('rekap/Rekap_SKSHHK')

  if (isBAP) {
    return `
<h2 style="text-align:center">PT. ITCI KARTIKA UTAMA</h2>
<h3 style="text-align:center">${label.toUpperCase()}</h3>
<p style="text-align:center">No. {{ no_ba }} &nbsp;&nbsp; Tanggal: {{ tanggal_ba }}</p>
<hr/>
<p>Yang bertanda tangan di bawah ini:</p>
<p><strong>Pihak I</strong> (PT. ITCI Kartika Utama)</p>
<p>Nama: {{ pihak_pertama }}<br/>Jabatan: {{ jabatan_pertama }}</p>
<p><strong>Pihak II</strong></p>
<p>Nama: {{ pihak_kedua }}<br/>Jabatan: {{ jabatan_kedua }}</p>
<p>Telah melaksanakan serah terima kayu bulat dengan rincian terlampir.</p>
<table>
  <tr><th>No</th><th>ID Kayu</th><th>Jenis</th><th>Volume (m³)</th></tr>
  <tr><td colspan="4">{{ batang_rows }}</td></tr>
</table>
<p><strong>Total Volume: {{ total_volume }} m³</strong></p>
<p>&nbsp;</p>
<p>Demikian berita acara ini dibuat dengan sebenarnya.</p>
<p>&nbsp;</p>
<table><tr>
  <td style="text-align:center;width:50%">Pihak I<br/><br/><br/>{{ pihak_pertama }}</td>
  <td style="text-align:center;width:50%">Pihak II<br/><br/><br/>{{ pihak_kedua }}</td>
</tr></table>
`
  }
  if (isRekap) {
    return `
<h2 style="text-align:center">REKAP SKSHHK</h2>
<p><strong>No. SKSHHK:</strong> {{ no_skshhk }}</p>
<p><strong>Pembeli:</strong> {{ pembeli }}</p>
<p><strong>Tanggal:</strong> {{ tanggal }}</p>
<table>
  <tr><th>No</th><th>ID Kayu</th><th>Jenis</th><th>Kelompok</th><th>Volume (m³)</th></tr>
  {% for b in batang %}
  <tr>
    <td>{{ loop.index }}</td>
    <td>{{ b.id_kayu }}</td>
    <td>{{ b.jenis }}</td>
    <td>{{ b.kelompok_jenis }}</td>
    <td>{{ b.volume_m3 }}</td>
  </tr>
  {% endfor %}
  <tr><td colspan="4"><strong>Total</strong></td><td><strong>{{ total_vol }}</strong></td></tr>
</table>
`
  }
  return `<h2>${label}</h2><p>Mulai mengedit template Anda di sini…</p>`
}

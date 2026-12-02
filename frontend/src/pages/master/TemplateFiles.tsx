/**
 * Template Laporan - kelola berkas .docx/.xlsx, daftar placeholder, alias & variabel.
 */
import { useState, useEffect, lazy, Suspense } from 'react'
import { Plus, Trash2, RefreshCw, CheckCircle, Download, Upload, ChevronDown, ChevronRight, AlertCircle, File, Wand2, PenLine, Copy, Code, FileSearch, History } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import { useConfirm } from '../../components/ConfirmModal'
import type { Rec } from '../../types/data'
import { UnggahPeriksaModal, RiwayatModal, TombolDaftarPenanda, BISA_DIPERIKSA } from './TemplatBantu'
// Editor WYSIWYG membawa tiptap + xlsx (~900 KB). Dimuat hanya saat tombol
// Edit ditekan, supaya membuka halaman Master tidak menunggu berkas sebesar itu.
const ExcelEditorModal = lazy(() => import('../../components/TemplateEditorModals')
  .then(m => ({ default: m.ExcelEditorModal })))
const WordEditorModal  = lazy(() => import('../../components/TemplateEditorModals')
  .then(m => ({ default: m.WordEditorModal })))

const JENIS_COLOR: Record<string, Rec> = {
  LMKB:  { bg:'var(--t-hijau-bg2)', color:'var(--t-hijau-tx2)' },
  BAP:   { bg:'var(--t-biru-bg2)', color:'var(--t-biru-tx2)' },
  Rekap: { bg:'var(--t-kuning-bg)', color:'var(--t-kuning-tx)' },
  Industri: { bg:'var(--t-ungu-bg2)', color:'var(--t-ungu-tx)' },
}

// ── Daftar placeholder Jinja2 per jenis template ─────────────
const PLACEHOLDER_GROUPS = [
  {
    id: 'bap',
    label: 'BAP BASTK & BAPB (.docx)',
    note: 'Pakai di berkas Word template. Ketik {{ var }} dalam satu run (jangan split format).',
    sections: [
      {
        judul: '📅 Tanggal (pilih format)',
        items: [
          { tag: '{{ tanggal_text }}',  desc: 'Tanggal bhs Indonesia',            contoh: '10 April 2026' },
          { tag: '{{ tanggal_angka }}', desc: 'Tanggal angka (DD/MM/YYYY)',        contoh: '10/04/2026' },
          { tag: '{{ tanggal_kata }}',  desc: 'Tanggal terbilang LENGKAP',         contoh: 'Rabu Tanggal Sepuluh Bulan April Tahun Dua Ribu Dua Puluh Enam' },
          { tag: '{{ nama_hari }}',     desc: 'Nama hari',                          contoh: 'Rabu' },
          { tag: '{{ hari_ba }}',       desc: 'Tanggal (angka)',                   contoh: '10' },
          { tag: '{{ bulan_ba }}',      desc: 'Bulan (nama)',                       contoh: 'April' },
          { tag: '{{ tahun_ba }}',      desc: 'Tahun',                              contoh: '2026' },
        ],
      },
      {
        judul: '📄 Nomor & dokumen',
        items: [
          { tag: '{{ nomor_ba }}',       desc: 'Nomor urut BA',                contoh: '125' },
          { tag: '{{ nomor_ba_full }}',  desc: 'Nomor BA lengkap',             contoh: '125/BASTK-KB/0804/2026' },
          { tag: '{{ no_ba }}',          desc: 'ID BA (alternatif format)',     contoh: '125-BA-10042026' },
          { tag: '{{ no_skshhk }}',      desc: 'Nomor SKSHHK',                  contoh: 'KB.B.2641423' },
          { tag: '{{ no_dkb }}',         desc: 'Nomor DKB',                      contoh: 'DKB-2026-0125' },
          { tag: '{{ po_perjanjian }}',  desc: 'Nomor PO / perjanjian',          contoh: '001/PO/2026' },
        ],
      },
      {
        judul: '👤 Pembeli & TPK',
        items: [
          { tag: '{{ pembeli }}',        desc: 'Nama pembeli',                   contoh: 'PT. ABC Sentosa' },
          { tag: '{{ alamat_pembeli }}', desc: 'Alamat pembeli',                  contoh: 'Jln. ...' },
          { tag: '{{ tujuan_pembeli }}', desc: 'Tujuan kirim',                    contoh: 'Surabaya' },
          { tag: '{{ lokasi_bongkar }}', desc: 'Lokasi bongkar',                   contoh: 'TPK Sby' },
          { tag: '{{ kode_tpk }}',       desc: 'Kode TPK',                        contoh: 'TPK-ANT-KM88' },
          { tag: '{{ nama_tpk }}',       desc: 'Nama TPK',                        contoh: 'TPK Antara KM 0' },
        ],
      },
      {
        judul: '✍ Tanda tangan',
        items: [
          { tag: '{{ pihak_pertama }}',  desc: 'Nama GANISPH (TTD kiri)',        contoh: 'Budi Santoso' },
          { tag: '{{ pihak_kedua }}',    desc: 'Nama pembeli (TTD kanan)',       contoh: 'Andi Wijaya' },
          { tag: '{{ no_reg_ganisph }}', desc: 'No. Register GANISPH',           contoh: '00123-13/PKB-R/XX/2024' },
          { tag: '{{ gm_operasi }}',     desc: 'Nama GM Operasi (pimpinan)',     contoh: 'Jurianto' },
          { tag: '{{ gm_jabatan }}',     desc: 'Jabatan pimpinan',                contoh: 'GM Operasi' },
        ],
      },
      {
        judul: '🔢 Total - angka & terbilang',
        items: [
          { tag: '{{ total_batang }}',           desc: 'Jumlah batang (angka)',          contoh: '15' },
          { tag: '{{ total_batang_terbilang }}', desc: 'Jumlah batang (terbilang)',      contoh: 'Lima Belas' },
          { tag: '{{ total_volume }}',           desc: 'Total volume m³ (2 desimal)',    contoh: '12,35' },
          { tag: '{{ total_volume_4d }}',        desc: 'Total volume m³ (4 desimal)',    contoh: '12,3456' },
          { tag: '{{ total_volume_angka }}',     desc: 'Total volume polos',              contoh: '12.35' },
          { tag: '{{ total_volume_terbilang }}', desc: 'Total volume (terbilang)',       contoh: 'Dua Belas Koma ...' },
        ],
      },
      {
        judul: '🌳 Per kelompok jenis (Meranti / RC / KI)',
        items: [
          { tag: '{{ batang_meranti }}',           desc: 'Batang Meranti (angka)',         contoh: '8' },
          { tag: '{{ batang_meranti_terbilang }}', desc: 'Batang Meranti (terbilang)',     contoh: 'Delapan' },
          { tag: '{{ volume_meranti }}',           desc: 'Volume Meranti (m³, 2 desimal)', contoh: '6,12' },
          { tag: '{{ batang_rc }}',                desc: 'Batang Rimba Campuran',           contoh: '5' },
          { tag: '{{ batang_rc_terbilang }}',      desc: 'Batang RC (terbilang)',           contoh: 'Lima' },
          { tag: '{{ volume_rc }}',                desc: 'Volume RC (m³, 2 desimal)',       contoh: '4,12' },
          { tag: '{{ batang_ki }}',                desc: 'Batang Kayu Indah',               contoh: '2' },
          { tag: '{{ batang_ki_terbilang }}',      desc: 'Batang KI (terbilang)',           contoh: 'Dua' },
          { tag: '{{ volume_ki }}',                desc: 'Volume KI (m³, 2 desimal)',       contoh: '2,12' },
        ],
      },
      {
        judul: '📐 Per kelompok diameter (cm)',
        items: [
          { tag: '{{ batang_d10 }}',            desc: 'Batang Ø 10-19 cm',           contoh: '3' },
          { tag: '{{ batang_d10_terbilang }}',  desc: 'Batang Ø 10-19 (terbilang)',  contoh: 'Tiga' },
          { tag: '{{ volume_d10 }}',            desc: 'Volume Ø 10-19 (m³)',         contoh: '0,45' },
          { tag: '{{ batang_d20 }}',            desc: 'Batang Ø 20-29 cm',           contoh: '4' },
          { tag: '{{ batang_d20_terbilang }}',  desc: 'Batang Ø 20-29 (terbilang)',  contoh: 'Empat' },
          { tag: '{{ volume_d20 }}',            desc: 'Volume Ø 20-29 (m³)',         contoh: '1,23' },
          { tag: '{{ batang_d30 }}',            desc: 'Batang Ø 30-39 cm',           contoh: '5' },
          { tag: '{{ batang_d30_terbilang }}',  desc: 'Batang Ø 30-39 (terbilang)',  contoh: 'Lima' },
          { tag: '{{ volume_d30 }}',            desc: 'Volume Ø 30-39 (m³)',         contoh: '2,67' },
          { tag: '{{ batang_d40 }}',            desc: 'Batang Ø 40-49 cm',           contoh: '2' },
          { tag: '{{ batang_d40_terbilang }}',  desc: 'Batang Ø 40-49 (terbilang)',  contoh: 'Dua' },
          { tag: '{{ volume_d40 }}',            desc: 'Volume Ø 40-49 (m³)',         contoh: '3,15' },
          { tag: '{{ batang_d50 }}',            desc: 'Batang Ø 50-59 cm',           contoh: '1' },
          { tag: '{{ batang_d50_terbilang }}',  desc: 'Batang Ø 50-59 (terbilang)',  contoh: 'Satu' },
          { tag: '{{ volume_d50 }}',            desc: 'Volume Ø 50-59 (m³)',         contoh: '2,45' },
          { tag: '{{ batang_d60 }}',            desc: 'Batang Ø ≥ 60 cm (Up)',       contoh: '0' },
          { tag: '{{ batang_d60_terbilang }}',  desc: 'Batang Ø ≥ 60 (terbilang)',   contoh: 'Nol' },
          { tag: '{{ volume_d60 }}',            desc: 'Volume Ø ≥ 60 (m³)',          contoh: '0,00' },
        ],
      },
    ],
    loops: [
      {
        judul: 'Tabel Daftar Batang',
        deskripsi: 'Letakkan {%tr for b in batang %} di sel PALING KIRI baris data, lalu {%tr endfor %} di sel paling kiri baris dummy berikutnya. Sintaks tr = loop seluruh baris tabel.',
        start: '{%tr for b in batang %}',
        end:   '{%tr endfor %}',
        fields: [
          { tag: '{{ b.no }}',         desc: 'No urut (1, 2, 3, ...)' },
          { tag: '{{ b.id_barcode }}', desc: 'ID Barcode / ID Kayu' },
          { tag: '{{ b.jenis }}',      desc: 'Jenis kayu' },
          { tag: '{{ b.kelompok }}',   desc: 'Kelompok (Meranti/RC/KI)' },
          { tag: '{{ b.panjang_m }}',  desc: 'Panjang (m)' },
          { tag: '{{ b.dp }}',         desc: 'Diameter pangkal (cm)' },
          { tag: '{{ b.du }}',         desc: 'Diameter ujung (cm)' },
          { tag: '{{ b.dr }}',         desc: 'Diameter rata-rata (cm)' },
          { tag: '{{ b.volume }}',     desc: 'Volume (m³, 2 desimal)' },
          { tag: '{{ b.volume_4d }}',  desc: 'Volume (m³, 4 desimal)' },
          { tag: '{{ b.keterangan }}', desc: 'Keterangan (BAIK : 0)' },
        ],
      },
    ],
  },
  {
    id: 'rekap_skshhk',
    label: 'Rekap SKSHHK (.docx)',
    note: 'Word template untuk rekap per SKSHHK.',
    items: [
      { tag: '{{ no_skshhk }}',    desc: 'Nomor SKSHHK',           contoh: 'KB.B.2641423' },
      { tag: '{{ pembeli }}',      desc: 'Nama pembeli',           contoh: 'PT. ABC Sentosa' },
      { tag: '{{ tanggal }}',      desc: 'Tanggal bahasa Indonesia', contoh: '10 April 2026' },
      { tag: '{{ no_dkb }}',       desc: 'Nomor DKB',               contoh: 'DKB-2026-0125' },
      { tag: '{{ total_batang }}', desc: 'Jumlah batang',           contoh: '15' },
      { tag: '{{ total_volume }}', desc: 'Total volume m³',         contoh: '12,3456' },
    ],
    loops: [
      {
        judul: 'Tabel Batang',
        deskripsi: 'Sama seperti BAP - pakai {%tr for b in batang %} di sel pertama row.',
        start: '{%tr for b in batang %}',
        end:   '{%tr endfor %}',
        fields: [
          { tag: '{{ b.no }}',        desc: 'No urut' },
          { tag: '{{ b.jenis }}',     desc: 'Jenis kayu' },
          { tag: '{{ b.panjang_m }}', desc: 'Panjang (m)' },
          { tag: '{{ b.dp }}',        desc: 'Diameter pangkal (cm)' },
          { tag: '{{ b.du }}',        desc: 'Diameter ujung (cm)' },
          { tag: '{{ b.dr }}',        desc: 'Diameter rata-rata (cm)' },
          { tag: '{{ b.volume }}',    desc: 'Volume (m³)' },
        ],
      },
    ],
  },
  {
    id: 'rekap_xlsx',
    label: 'Rekap Penjualan & Lampiran BAPB (.xlsx)',
    note: 'Letakkan placeholder di sel header baris 1-6 (di baris atas baris data). Pakai {{ var }} biasa, sistem replace per cell sebelum tulis data.',
    items: [
      { tag: '{{ nama_pembeli }}',     desc: 'Nama pembeli / "Semua Pembeli"', contoh: 'PT. ABC Sentosa' },
      { tag: '{{ periode_label }}',    desc: 'Rentang periode',                contoh: '1 April 2026 s/d 30 April 2026' },
      { tag: '{{ tgl_dari }}',         desc: 'Tanggal mulai (YYYY-MM-DD)',     contoh: '2026-04-01' },
      { tag: '{{ tgl_ke }}',           desc: 'Tanggal akhir (YYYY-MM-DD)',     contoh: '2026-04-30' },
      { tag: '{{ nomor_ba }}',         desc: 'Nomor BA (lampiran BAPB)',       contoh: '125' },
      { tag: '{{ tanggal_ba }}',       desc: 'Tanggal BA bahasa Indonesia',     contoh: '10 April 2026' },
      { tag: '{{ alamat_pembeli }}',   desc: 'Alamat pembeli',                  contoh: 'Jln. ...' },
      { tag: '{{ tujuan_pembeli }}',   desc: 'Tujuan kirim pembeli',            contoh: 'Surabaya' },
      { tag: '{{ lokasi_bongkar }}',   desc: 'Lokasi bongkar',                  contoh: 'TPK Sby' },
      { tag: '{{ nama_tpk }}',         desc: 'Nama TPK sumber',                 contoh: 'TPK Antara KM 0' },
      { tag: '{{ petugas_ganisph }}',  desc: 'Nama GANISPH',                    contoh: 'Budi Santoso' },
      { tag: '{{ no_reg_ganisph }}',   desc: 'No. Reg GANISPH',                 contoh: '00123-13/PKB-R/XX/2024' },
      { tag: '{{ total_batang }}',     desc: 'Total batang',                    contoh: '15' },
      { tag: '{{ total_volume }}',     desc: 'Total volume',                    contoh: '12,3456' },
    ],
    loops: [],
  },
]
function PlaceholderCheatSheet() {
  const [open, setOpen] = useState(false)
  const [activeGroup, setActiveGroup] = useState('bap')

  const handleCopy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success(`Disalin: ${text}`) }
    catch { toast.error('Gagal menyalin') }
  }

  const group = PLACEHOLDER_GROUPS.find(g => g.id === activeGroup) || PLACEHOLDER_GROUPS[0]

  return (
    <div className="card overflow-hidden" style={{ borderLeft:'3px solid var(--t-cyan-kuat)' }}>
      <button onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between p-3 text-left hover:bg-opacity-50"
        style={{ background: open ? '#ecfeff' : 'transparent' }}>
        <div className="flex items-center gap-2">
          <Code size={14} style={{ color:'var(--t-cyan-kuat)' }}/>
          <span className="font-semibold text-sm" style={{ color:'#0e7490' }}>
            Cheat Sheet Placeholder Jinja2
          </span>
          <span className="text-xs px-2 py-0.5 rounded" style={{ background:'#cffafe', color:'#0e7490' }}>
            klik tag untuk salin
          </span>
        </div>
        {open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
      </button>

      {open && (
        <div className="p-3 border-t" style={{ borderColor:'#cffafe' }}>
          <div className="flex gap-1 mb-3 flex-wrap">
            {PLACEHOLDER_GROUPS.map(g => (
              <button key={g.id} onClick={() => setActiveGroup(g.id)}
                className="px-3 py-1 rounded text-xs font-medium"
                style={{
                  background: activeGroup === g.id ? 'var(--t-cyan-kuat)' : 'var(--c-surface2)',
                  color:      activeGroup === g.id ? '#fff' : 'var(--c-text2)',
                }}>{g.label}</button>
            ))}
          </div>

          <div className="text-xs mb-2 italic" style={{ color:'var(--c-text2)' }}>{group.note}</div>

          {/* Custom variable builder - hanya untuk grup BAP */}
          {activeGroup === 'bap' && <CustomVarBuilder/>}
          {activeGroup === 'bap' && <AliasManager/>}

          {/* Render items flat ATAU sections (dengan judul sub-grup) */}
          {group.sections ? group.sections.map(sec => (
            <div key={sec.judul} className="mb-3">
              <div className="text-xs font-semibold mb-1 px-1" style={{ color:'#0e7490' }}>{sec.judul}</div>
              <div className="grid grid-cols-2 gap-1">
                {sec.items.map(it => (
                  <button key={it.tag} onClick={() => handleCopy(it.tag)}
                    className="flex items-center gap-2 p-2 rounded text-left hover:bg-opacity-50 transition-colors"
                    style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}
                    title={`Klik untuk salin: ${it.tag}`}>
                    <Copy size={11} style={{ color:'var(--t-cyan-kuat)', flexShrink:0 }}/>
                    <code className="text-xs font-mono" style={{ color:'#0e7490' }}>{it.tag}</code>
                    <span className="text-xs flex-1 truncate" style={{ color:'var(--c-text2)' }}>{it.desc}</span>
                    <span className="text-xs font-mono opacity-60 truncate" style={{ maxWidth:140 }}>{it.contoh}</span>
                  </button>
                ))}
              </div>
            </div>
          )) : (
            <div className="grid grid-cols-2 gap-1 mb-3">
              {group.items?.map(it => (
                <button key={it.tag} onClick={() => handleCopy(it.tag)}
                  className="flex items-center gap-2 p-2 rounded text-left hover:bg-opacity-50 transition-colors"
                  style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}
                  title={`Klik untuk salin: ${it.tag}`}>
                  <Copy size={11} style={{ color:'var(--t-cyan-kuat)', flexShrink:0 }}/>
                  <code className="text-xs font-mono" style={{ color:'#0e7490' }}>{it.tag}</code>
                  <span className="text-xs flex-1 truncate" style={{ color:'var(--c-text2)' }}>{it.desc}</span>
                  <span className="text-xs font-mono opacity-60 truncate" style={{ maxWidth:120 }}>{it.contoh}</span>
                </button>
              ))}
            </div>
          )}

          {/* Loop blocks */}
          {group.loops.map((lp, idx) => (
            <div key={idx} className="p-3 rounded mb-2" style={{ background:'var(--t-kuning-bg3)', border:'1px solid #fcd34d' }}>
              <div className="font-semibold text-xs mb-1" style={{ color:'var(--t-oranye-tx)' }}>
                🔁 {lp.judul}
              </div>
              <div className="text-xs mb-2" style={{ color:'#78350f' }}>{lp.deskripsi}</div>
              <div className="flex gap-1 mb-2">
                <button onClick={() => handleCopy(lp.start)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs font-mono"
                  style={{ background:'#fff', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={10}/> {lp.start}
                </button>
                <button onClick={() => handleCopy(lp.end)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs font-mono"
                  style={{ background:'#fff', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={10}/> {lp.end}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {lp.fields.map(f => (
                  <button key={f.tag} onClick={() => handleCopy(f.tag)}
                    className="flex items-center gap-2 p-1.5 rounded text-left hover:bg-opacity-50"
                    style={{ background:'#fff', border:'1px solid #fcd34d' }}>
                    <Copy size={10} style={{ color:'var(--t-oranye-tx)', flexShrink:0 }}/>
                    <code className="text-xs font-mono" style={{ color:'var(--t-oranye-tx)' }}>{f.tag}</code>
                    <span className="text-xs flex-1 truncate" style={{ color:'#78350f' }}>{f.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}

          <div className="text-xs mt-3 p-2 rounded" style={{ background:'var(--t-merah-bg2)', color:'var(--t-merah-tx2)', border:'1px solid #fecaca' }}>
            ⚠ <b>Wajib:</b> Ketik <code>{'{{ var }}'}</code> dalam satu kali ketik di Word. Jika ada bold/italic/font berbeda di tengah <code>{'{{'}</code>...<code>{'}}'}</code>, sistem gagal parse. Solusi: select keseluruhan tag → Format → reset jadi format seragam.
          </div>
        </div>
      )}
    </div>
  )
}

// ── Alias Manager - user define custom variable names ────────────────
function AliasManager() {
  const [aliases, setAliases] = useState<Rec>({})   // { alias_name: source }
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [newName, setNewName] = useState('')
  const [newSrc,  setNewSrc]  = useState('')
  const [preview, setPreview] = useState<Rec | null>(null)
  const [checking, setChecking] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/template/aliases'); setAliases(data || {}) }
    catch { setAliases({}) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const save = async (updated: any) => {
    setSaving(true)
    try {
      await api.put('/template/aliases', updated)
      setAliases(updated)
      toast.success('Alias disimpan')
    } catch (e) {
      tampilGalat(e, 'Gagal simpan')
    } finally { setSaving(false) }
  }

  const handleAdd = () => {
    const name = newName.trim()
    const src  = newSrc.trim()
    if (!name || !src) { toast.error('Nama & sumber wajib diisi'); return }
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) {
      toast.error('Nama hanya huruf/angka/underscore, mulai huruf'); return
    }
    save({ ...aliases, [name]: src })
    setNewName(''); setNewSrc('')
  }

  const handleDelete = (name: string) => {
    const upd = { ...aliases }
    delete upd[name]
    save(upd)
  }

  const handleCek = async () => {
    setChecking(true)
    try {
      const { data } = await api.get('/template/variables/preview')
      setPreview(data)
      toast.success(`Pratinjau BA ${data.no_ba} dimuat`)
    } catch (e) {
      toast.error('Gagal cek data')
    } finally { setChecking(false) }
  }

  const handleCopy = (name: string) => {
    const tag = `{{ ${name} }}`
    navigator.clipboard.writeText(tag).then(() => toast.success(`Disalin: ${tag}`))
  }

  if (loading) return <div className="text-xs p-2">Memuat alias...</div>

  return (
    <div className="p-3 rounded mb-3" style={{ background:'var(--t-kuning-bg3)', border:'1px solid #fcd34d' }}>
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-semibold" style={{ color:'var(--t-oranye-tx)' }}>
          🏷 Alias Custom - Definisikan nama variable sendiri
        </div>
        <button onClick={handleCek} disabled={checking}
          className="btn btn-sm flex items-center gap-1"
          style={{ background:'#92400e', color:'#fff', border:'none', fontSize:11 }}>
          {checking ? <RefreshCw size={11} className="animate-spin"/> : <CheckCircle size={11}/>}
          Cek Data Real
        </button>
      </div>

      <div className="text-xs mb-2 italic" style={{ color:'#78350f' }}>
        Contoh: <b>total_btg_10d</b> → <b>batang_d10</b> (alias dari variabel), atau <b>total_grp_kayu</b> → <b>batang_d50_n + batang_d60_n</b> (ekspresi Jinja2).
      </div>

      {/* Form tambah alias */}
      <div className="grid grid-cols-12 gap-2 mb-2 items-end">
        <div className="col-span-3">
          <label className="text-xs block mb-1" style={{ color:'var(--t-oranye-tx)' }}>Nama Alias</label>
          <input type="text" value={newName} onChange={e => setNewName(e.target.value)}
            placeholder="total_btg_10d"
            className="input text-xs w-full font-mono"/>
        </div>
        <div className="col-span-7">
          <label className="text-xs block mb-1" style={{ color:'var(--t-oranye-tx)' }}>Sumber (variable / ekspresi)</label>
          <input type="text" value={newSrc} onChange={e => setNewSrc(e.target.value)}
            placeholder="batang_d10  ATAU  batang_d50_n + batang_d60_n"
            className="input text-xs w-full font-mono"/>
        </div>
        <div className="col-span-2">
          <button onClick={handleAdd} disabled={saving}
            className="btn btn-primary btn-sm w-full flex items-center gap-1 justify-center"
            style={{ background:'#92400e', border:'none', fontSize:11 }}>
            <Plus size={11}/> Tambah
          </button>
        </div>
      </div>

      {/* Daftar alias */}
      {Object.keys(aliases).length === 0 ? (
        <div className="text-xs italic p-2 text-center" style={{ color:'#a16207' }}>
          Belum ada alias. Tambahkan di atas.
        </div>
      ) : (
        <div className="space-y-1">
          {Object.entries(aliases).map(([name, src]) => {
            const val = preview?.values[name]
            const isError = typeof val === 'string' && val.startsWith('<error')
            return (
              <div key={name} className="flex items-center gap-2 p-2 rounded"
                style={{ background:'#fff', border:'1px solid #fcd34d' }}>
                <button onClick={() => handleCopy(name)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs font-mono"
                  style={{ background:'var(--t-kuning-bg3)', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={10}/> {`{{ ${name} }}`}
                </button>
                <span className="text-xs opacity-60">←</span>
                <code className="text-xs flex-1 font-mono" style={{ color:'#78350f' }}>{src}</code>
                {preview && (
                  <span className="text-xs px-2 py-0.5 rounded font-mono"
                    style={{
                      background: isError ? 'var(--t-merah-bg2)' : 'var(--t-hijau-bg2)',
                      color: isError ? 'var(--t-merah-tx2)' : 'var(--t-hijau-tx)',
                    }}>
                    = {val === undefined ? '(undefined)' : String(val)}
                  </span>
                )}
                <button aria-label="Hapus" title="Hapus" onClick={() => handleDelete(name)}
                  className="btn btn-sm px-2"
                  style={{ background:'var(--t-merah-bg2)', color:'var(--t-merah-tx2)', border:'1px solid var(--t-merah-garis)', fontSize:10 }}>
                  <Trash2 size={11}/>
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Variable Builder - generic semua variabel + tombol Cek data ─────
// Vars yang punya _n raw variant (boleh dipakai di Expression Mode)
const MATH_PREFIXES = ['batang_', 'volume_', 'total_batang', 'total_volume']
const isMathable = (name: string) => MATH_PREFIXES.some(p => name.startsWith(p)) && !name.endsWith('_terbilang')
const toMathName = (name: string) => {
  // strip _4d / _angka suffixes → tambah _n
  let n = name.replace(/_4d$/, '').replace(/_angka$/, '')
  return n.endsWith('_n') ? n : n + '_n'
}
function CustomVarBuilder() {
  const [meta,    setMeta]    = useState<Rec | null>(null)        // { kategori, variables }
  const [kategori, setKategori] = useState('')
  const [varName, setVarName] = useState('')
  const [search,  setSearch]  = useState('')
  const [noBa,    setNoBa]    = useState('')
  const [preview, setPreview] = useState<Rec | null>(null)        // { values, no_ba, ... }
  const [checking, setChecking] = useState(false)
  // Expression mode
  const [exprMode, setExprMode] = useState(false)
  const [exprA, setExprA] = useState('')
  const [exprB, setExprB] = useState('')
  const [exprOp, setExprOp] = useState('+')

  useEffect(() => {
    api.get('/template/variables/metadata').then(({data}) => {
      setMeta(data)
      const firstKat = data.kategori[0]
      setKategori(firstKat)
      setVarName(data.variables[firstKat][0]?.name || '')
    }).catch(() => {})
  }, [])

  if (!meta) return <div className="text-xs p-2" style={{ color:'var(--c-text2)' }}>Memuat variabel...</div>

  // Filter berdasarkan search di kategori aktif
  const varsInKat = meta.variables[kategori] || []
  const filtered  = search
    ? varsInKat.filter((v: any) => v.name.toLowerCase().includes(search.toLowerCase())
                          || v.desc.toLowerCase().includes(search.toLowerCase()))
    : varsInKat

  const selectedVar = varsInKat.find((v: any) => v.name === varName) || filtered[0]

  // Tag: mode normal pakai tag standar, mode ekspresi rakit dari A op B
  const tag = exprMode
    ? (exprA && exprB ? `{{ ${toMathName(exprA)} ${exprOp} ${toMathName(exprB)} }}` : '')
    : (selectedVar ? selectedVar.tag : '')

  // Semua var math-able untuk dropdown ekspresi
  const allMathVars = meta
    ? (Object.values(meta.variables).flat() as Rec[]).filter(v => isMathable(v.name))
    : []

  const handleCopy = async () => {
    if (!tag) return
    try { await navigator.clipboard.writeText(tag); toast.success(`Disalin: ${tag}`) }
    catch { toast.error('Gagal menyalin') }
  }

  const handleCek = async () => {
    setChecking(true)
    try {
      const url = noBa ? `/template/variables/preview?no_ba=${encodeURIComponent(noBa)}`
                       : '/template/variables/preview'
      const { data } = await api.get(url)
      setPreview(data)
      toast.success(`Data BA ${data.no_ba} dimuat`)
    } catch (e) {
      tampilGalat(e, 'Gagal cek data')
      setPreview(null)
    } finally { setChecking(false) }
  }

  // Preview value: mode normal pakai value var langsung, mode ekspresi hitung sendiri
  let previewValue = null
  let dataTersedia = null
  if (preview) {
    if (exprMode && exprA && exprB) {
      const a = Number(preview.values[toMathName(exprA)] ?? 0)
      const b = Number(preview.values[toMathName(exprB)] ?? 0)
      let r = 0
      if      (exprOp === '+') r = a + b
      else if (exprOp === '-') r = a - b
      else if (exprOp === '*') r = a * b
      else if (exprOp === '/') r = b ? a / b : 0
      previewValue = Number.isInteger(r) ? r : Number(r.toFixed(4))
      dataTersedia = r !== 0
    } else if (selectedVar) {
      previewValue = preview.values[selectedVar.name]
      dataTersedia = previewValue !== undefined && previewValue !== null
                  && previewValue !== '' && previewValue !== '-' && previewValue !== 0
    }
  }

  return (
    <div className="p-3 rounded mb-3" style={{ background:'#f0f9ff', border:'1px solid #bae6fd' }}>
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-semibold" style={{ color:'var(--t-sky-tx)' }}>
          🛠 Variable Builder - Pilih & Cek Data
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs flex items-center gap-1" style={{ color:'var(--t-sky-tx)' }}>
            <input type="checkbox" checked={exprMode} onChange={e => setExprMode(e.target.checked)}/>
            <b>Mode Ekspresi (penjumlahan)</b>
          </label>
        </div>
      </div>

      {!exprMode && (
        <>
          {/* Row 1: kategori + search */}
          <div className="grid grid-cols-2 gap-2 mb-2">
            <div>
              <label className="text-xs block mb-1" style={{ color:'var(--t-sky-tx)' }}>Kategori</label>
              <select value={kategori} onChange={e => { setKategori(e.target.value); setVarName(''); setSearch('') }}
                className="input text-xs w-full">
                {meta.kategori.map((k: string) => <option key={k} value={k}>{k} ({meta.variables[k].length})</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs block mb-1" style={{ color:'var(--t-sky-tx)' }}>Cari variabel</label>
              <input type="text" value={search} onChange={e => setSearch(e.target.value)}
                placeholder="ketik nama/deskripsi..." className="input text-xs w-full"/>
            </div>
          </div>

          {/* Row 2: pilih variabel */}
          <div className="mb-2">
            <label className="text-xs block mb-1" style={{ color:'var(--t-sky-tx)' }}>Pilih Variabel ({filtered.length} hasil)</label>
            <select value={varName} onChange={e => setVarName(e.target.value)} size={6}
              className="input text-xs w-full font-mono">
              {filtered.map((v: any) => (
                <option key={v.name} value={v.name}>
                  {v.tag}  -  {v.desc}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {exprMode && (
        <div className="p-2 rounded mb-2" style={{ background:'#fff', border:'1px dashed var(--t-sky-tx)' }}>
          <div className="text-xs mb-2 italic" style={{ color:'var(--t-sky-tx)' }}>
            Hasil: <code>{`{{ var1 ${exprOp} var2 }}`}</code> - pakai variabel angka (otomatis suffix _n).
            Contoh: batang Ø50-59 + Ø≥60.
          </div>
          <div className="grid grid-cols-7 gap-2 items-end">
            <div className="col-span-3">
              <label className="text-xs block mb-1" style={{ color:'var(--t-sky-tx)' }}>Variabel A</label>
              <select value={exprA} onChange={e => setExprA(e.target.value)} className="input text-xs w-full font-mono">
                <option value="">— Pilih —</option>
                {allMathVars.map(v => <option key={v.name} value={v.name}>{v.name} ({v.desc})</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs block mb-1" style={{ color:'var(--t-sky-tx)' }}>Op</label>
              <select value={exprOp} onChange={e => setExprOp(e.target.value)} className="input text-xs w-full">
                <option value="+">+</option>
                <option value="-">−</option>
                <option value="*">×</option>
                <option value="/">÷</option>
              </select>
            </div>
            <div className="col-span-3">
              <label className="text-xs block mb-1" style={{ color:'var(--t-sky-tx)' }}>Variabel B</label>
              <select value={exprB} onChange={e => setExprB(e.target.value)} className="input text-xs w-full font-mono">
                <option value="">— Pilih —</option>
                {allMathVars.map(v => <option key={v.name} value={v.name}>{v.name} ({v.desc})</option>)}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Row 3: tag preview + tombol */}
      <div className="flex items-center gap-2 p-2 rounded mb-2" style={{ background:'#fff', border:'1px solid #bae6fd' }}>
        <code className="text-xs font-mono flex-1" style={{ color:'#0c4a6e' }}>{tag || '(pilih variabel)'}</code>
        {selectedVar && <span className="text-xs" style={{ color:'var(--t-sky-tx)' }}>{selectedVar.desc}</span>}
        <button onClick={handleCopy} disabled={!tag}
          className="btn btn-sm flex items-center gap-1"
          style={{ background:'var(--t-sky-tx)', color:'#fff', border:'none', fontSize:11 }}>
          <Copy size={11}/> Salin
        </button>
      </div>

      {/* Row 4: cek data real */}
      <div className="flex items-center gap-2 mb-2 p-2 rounded" style={{ background:'#fefce8', border:'1px solid #fde047' }}>
        <label className="text-xs whitespace-nowrap" style={{ color:'#854d0e' }}>No. BA (opsional):</label>
        <input type="text" value={noBa} onChange={e => setNoBa(e.target.value)}
          placeholder="kosongkan = BA terbaru" className="input text-xs flex-1"
          style={{ background:'#fff' }}/>
        <button onClick={handleCek} disabled={checking}
          className="btn btn-sm flex items-center gap-1"
          style={{ background:'#854d0e', color:'#fff', border:'none', fontSize:11 }}>
          {checking ? <RefreshCw size={11} className="animate-spin"/> : <CheckCircle size={11}/>}
          Cek Data
        </button>
      </div>

      {/* Hasil preview */}
      {preview && selectedVar && (
        <div className="p-2 rounded text-xs" style={{
          background: dataTersedia ? 'var(--t-hijau-bg2)' : 'var(--t-merah-bg2)',
          border: `1px solid ${dataTersedia ? 'var(--t-hijau-garis)' : 'var(--t-merah-garis)'}`,
          color:  dataTersedia ? 'var(--t-hijau-tx)' : 'var(--t-merah-tx2)',
        }}>
          <div className="font-semibold mb-1">
            {dataTersedia
              ? <><CheckCircle size={11} style={{ display:'inline', marginRight:4 }}/>Data tersedia di BA {preview.no_ba}</>
              : <><AlertCircle size={11} style={{ display:'inline', marginRight:4 }}/>Data kosong / tidak ada di BA {preview.no_ba}</>}
          </div>
          <div>Nilai: <code className="font-mono">{String(previewValue ?? '(null)')}</code></div>
          <div className="opacity-70 mt-1">
            Tanggal BA: {preview.tanggal_ba} | Jumlah batang: {preview.jumlah_batang}
          </div>
        </div>
      )}

      {/* Loop info */}
      {meta.loops && meta.loops.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer font-semibold" style={{ color:'var(--t-sky-tx)' }}>
            🔁 Loop tabel batang ({meta.loops[0].fields.length} field)
          </summary>
          <div className="mt-2 p-2 rounded" style={{ background:'#fff', border:'1px solid #bae6fd' }}>
            <div className="mb-2">
              Letakkan tag start/end di <b>sel pertama</b> baris tabel:
            </div>
            <div className="flex gap-1 mb-2">
              {[meta.loops[0].syntax_start, meta.loops[0].syntax_end].map(s => (
                <button key={s} onClick={() => navigator.clipboard.writeText(s).then(() => toast.success(`Disalin: ${s}`))}
                  className="px-2 py-1 rounded font-mono text-xs"
                  style={{ background:'var(--t-kuning-bg3)', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={9} style={{ display:'inline', marginRight:2 }}/>{s}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {meta.loops[0].fields.map((f: Rec) => (
                <button key={f.tag} onClick={() => navigator.clipboard.writeText(f.tag).then(() => toast.success(`Disalin: ${f.tag}`))}
                  className="flex items-center gap-2 p-1.5 rounded text-left"
                  style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
                  <Copy size={10} style={{ color:'var(--t-cyan-kuat)' }}/>
                  <code className="text-xs font-mono" style={{ color:'#0e7490' }}>{f.tag}</code>
                  <span className="text-xs flex-1 truncate" style={{ color:'var(--c-text2)' }}>{f.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </details>
      )}
    </div>
  )
}
export function TabTemplateFiles() {
  const confirmDialog = useConfirm()
  const [files, setFiles]           = useState<Rec[]>([])
  const [loading, setLoading]       = useState(true)
  const [unggahModal, setUnggahModal] = useState<{ file: Rec; tersimpan: boolean } | null>(null)
  const [riwayatModal, setRiwayatModal] = useState<Rec | null>(null)
  const [generating, setGenerating] = useState<string | null>(null)
  const [filter, setFilter]         = useState('Semua')
  const [editModal, setEditModal]   = useState<Rec | null>(null)  // file object being edited

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/template/files'); setFiles(data) }
    catch { setFiles([]) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  // Buka editor; auto-generate file default dulu jika belum ada
  const handleEditWithGenerate = async (f: any) => {
    if (!f.ada && f.generator) {
      setGenerating(f.key)
      try {
        const encoded = f.key.replace('/', '__')
        await api.post(`/template/files/${encoded}/generate`, { overwrite: false }, { silent: true })
        const { data: updated } = await api.get('/template/files')
        setFiles(updated)
        const updatedFile = updated.find((x: Rec) => x.key === f.key) || f
        setEditModal({ ...updatedFile, ada: true })
      } catch {
        setEditModal(f)
      } finally {
        setGenerating(null)
      }
    } else {
      setEditModal(f)
    }
  }

  // Generate semua template hybrid yang belum punya file
  const handleGenerateAll = async () => {
    const missing = files.filter(f => f.mode === 'hybrid' && !f.ada && f.generator)
    if (!missing.length) { toast.success('Semua template default sudah ada'); return }
    setGenerating('__all__')
    let ok = 0, fail = 0
    for (const f of missing) {
      try {
        const encoded = f.key.replace('/', '__')
        await api.post(`/template/files/${encoded}/generate`, { overwrite: false }, { silent: true })
        ok++
      } catch { fail++ }
    }
    await load()
    setGenerating(null)
    if (ok) toast.success(`${ok} template default berhasil di-generate${fail ? `, ${fail} gagal` : ''}`)
    else toast.error('Gagal generate template default')
  }

  const handleDownload = async (f: any) => {
    try {
      const encoded = f.key.replace('/', '__')
      const res = await api.get(`/template/files/${encoded}/download`, { responseType:'blob' })
      const url = URL.createObjectURL(res.data)
      const a   = document.createElement('a')
      a.href = url; a.download = f.nama_file; a.click()
      URL.revokeObjectURL(url)
    } catch {}
  }

  const fmtDate = (ts: any) => {
    if (!ts) return '-'
    return new Date(ts * 1000).toLocaleString('id-ID', {
      day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'
    })
  }

  const handleConvertMarkers = async (f: any) => {
    if (!(await confirmDialog({
      title: 'Konversi Marker?',
      message: `Sistem akan ubah marker [NOMOR_BA], [PEMBELI], [B_NO], dll di berkas '${f.label}' menjadi Jinja2 placeholder.\n\nLanjutkan?`,
      confirmText: 'Ya, Konversi',
      variant: 'info',
    }))) return
    try {
      const encoded = f.key.replace('/', '__')
      const { data } = await api.post(`/template/files/${encoded}/convert-markers`)
      toast.success(data.pesan)
      load()
    } catch (e) {
      tampilGalat(e, 'Gagal konversi')
    }
  }

  const handleGenerate = async (f: any, overwrite = false) => {
    if (overwrite && !(await confirmDialog({
      title: 'Timpa Template?',
      message: `Template '${f.label}' sudah ada.\nTimpa dengan template dasar baru? Perubahan kustom Anda akan hilang.`,
      confirmText: 'Ya, Timpa',
      variant: 'warn',
    }))) return
    setGenerating(f.key)
    try {
      const encoded = f.key.replace('/', '__')
      const {data} = await api.post(`/template/files/${encoded}/generate`, { overwrite, silent: true }, { silent: true })
      toast.success(data.pesan)
      load()
    } catch(e) {
      if (e.response?.status === 409) {
        handleGenerate(f, true)
      } else {
        tampilGalat(e, 'Gagal generate template')
      }
    } finally { setGenerating(null) }
  }

  const jenisKeys = ['Semua', ...new Set(files.map(f => f.jenis))]
  const filtered  = filter === 'Semua' ? files : files.filter(f => f.jenis === filter)

  return (
    <div className="space-y-4">
      {unggahModal && (
        <UnggahPeriksaModal file={unggahModal.file} tersimpan={unggahModal.tersimpan}
          onClose={() => setUnggahModal(null)} onSaved={() => load()} />
      )}
      {riwayatModal && (
        <RiwayatModal file={riwayatModal} onClose={() => setRiwayatModal(null)} onRestored={() => load()} />
      )}

      {/* WYSIWYG Editor Modals */}
      {editModal && (
        <Suspense fallback={
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center"
            style={{ background: 'rgba(0,0,0,.4)' }}>
            <div className="card px-5 py-4 flex items-center gap-3">
              <RefreshCw size={18} className="animate-spin" />
              <span className="text-sm">Menyiapkan editor…</span>
            </div>
          </div>
        }>
          {editModal.tipe === 'xlsx' ? (
            <ExcelEditorModal file={editModal}
              onClose={() => setEditModal(null)} onSaved={() => load()} />
          ) : (
            <WordEditorModal file={editModal}
              onClose={() => setEditModal(null)} onSaved={() => load()} />
          )}
        </Suspense>
      )}

      {/* Stats */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { label:'Total Template',           val: files.length,                                                       color:'var(--c-accent)' },
          { label:'Berkas Aktif (Editable)',     val: files.filter(f=>f.ada).length,                                      color:'#15803d' },
          { label:'Perlu Dibuat (Default)',   val: files.filter(f=>f.mode==='hybrid'&&!f.ada).length,                  color:'var(--t-oranye-tx2)' },
          { label:'Pakai Kode Fallback',      val: files.filter(f=>f.mode==='hybrid'&&!f.ada).length,                  color:'var(--t-ungu-kuat)' },
        ].map(s => (
          <div key={s.label} className="card p-3 text-center">
            <div className="text-2xl font-bold font-mono" style={{ color: s.color }}>{s.val}</div>
            <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filter + Generate Semua */}
      <div className="flex gap-2 flex-wrap items-center">
        {jenisKeys.map(k => (
          <button key={k} onClick={() => setFilter(k)}
            className="px-3 py-1 rounded text-xs font-medium transition-colors"
            style={{
              background: filter===k ? 'var(--c-accent)' : 'var(--c-surface2)',
              color: filter===k ? '#fff' : 'var(--c-text2)',
            }}>{k}</button>
        ))}
        <div className="flex-1"/>
        <TombolDaftarPenanda/>
        {files.some(f => f.mode==='hybrid' && !f.ada) && (
          <button
            onClick={handleGenerateAll}
            disabled={generating === '__all__'}
            className="btn btn-sm flex items-center gap-1.5 px-3"
            style={{ background:'var(--t-oranye-tx2)', color:'#fff', border:'none', fontSize:12 }}
            title="Buat template default dari kode untuk semua yang belum ada file-nya">
            {generating === '__all__'
              ? <RefreshCw size={12} className="animate-spin"/>
              : <Wand2 size={12}/>}
            Buat Default Semua
          </button>
        )}
      </div>

      <PlaceholderCheatSheet/>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Label / Keterangan</th>
                <th>Nama Berkas</th>
                <th>Jenis</th>
                <th>Tipe</th>
                <th>Mode</th>
                <th className="num">Ukuran</th>
                <th>Diperbarui</th>
                <th className="ctr">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(f => {
                const jc = JENIS_COLOR[f.jenis] || { bg:'var(--t-abu-bg)', color:'var(--t-abu-tx2)' }
                return (
                  <tr key={f.key}>
                    <td>
                      <div className="font-medium text-sm">{f.label}</div>
                      {f.form_no && <div className="text-xs font-mono mt-0.5" style={{ color:'var(--c-text2)' }}>{f.form_no}</div>}
                      <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)', opacity:0.7 }}>{f.keterangan}</div>
                    </td>
                    <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{f.nama_file}</td>
                    <td>
                      <span className="badge text-xs" style={{ background: jc.bg, color: jc.color }}>{f.jenis}</span>
                    </td>
                    <td>
                      {f.tipe === 'xlsx'
                        ? <span className="badge badge-teal text-xs">XLSX</span>
                        : <span className="badge badge-blue text-xs">DOCX</span>}
                    </td>
                    <td>
                      {f.mode === 'file'
                        ? <span className="flex items-center gap-1 text-xs" style={{ color:'var(--t-hijau-tx2)' }}><CheckCircle size={11}/>Berkas</span>
                        : f.mode === 'hybrid'
                          ? <span className="flex items-center gap-1 text-xs" style={{ color:'var(--t-oranye-tx2)' }}>
                              <Wand2 size={11}/>Hybrid
                            </span>
                          : <span className="flex items-center gap-1 text-xs" style={{ color:'var(--t-ungu-kuat)' }}>
                              <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
                              Kode
                            </span>
                      }
                    </td>
                    <td className="num font-mono text-xs">{f.ukuran_kb ? `${f.ukuran_kb} KB` : '-'}</td>
                    <td className="text-xs" style={{ color:'var(--c-text2)' }}>{fmtDate(f.diperbarui)}</td>
                    <td className="ctr" style={{ minWidth: 160 }}>
                      {f.mode === 'file' ? (
                        <div className="flex flex-col gap-1 items-center">
                          <div className="flex items-center gap-1">
                            {f.ada && (
                              <button onClick={() => handleDownload(f)} title="Unduh template"
                                className="btn btn-secondary btn-sm px-2">
                                <Download size={12}/>
                              </button>
                            )}
                            {f.ada && (
                              <button
                                onClick={() => setEditModal(f)}
                                title="Edit template langsung di browser"
                                className="btn btn-sm px-2 flex items-center gap-1"
                                style={{ background:'#4f46e5', color:'#fff', border:'none', fontSize:11 }}>
                                <PenLine size={11}/> Edit
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <button onClick={() => setUnggahModal({ file: f, tersimpan: false })}
                              title={f.ada ? 'Ganti template (unggah berkas baru)' : 'Unggah template'}
                              className="btn btn-primary btn-sm px-2">
                              <Upload size={12}/>
                            </button>
                            {f.ada && (
                              <button onClick={() => setRiwayatModal(f)} title="Riwayat versi (unduh / kembalikan)"
                                className="btn btn-secondary btn-sm px-2">
                                <History size={12}/>
                              </button>
                            )}
                          </div>
                        </div>
                      ) : f.mode === 'hybrid' ? (
                        <div className="flex flex-col gap-1 items-center">
                          {/* Baris 1: Generate + Download */}
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleGenerate(f)}
                              disabled={generating === f.key}
                              title={f.ada
                                ? 'Buat ulang: buat ulang template dasar (akan menimpa berkas lama)'
                                : 'Buat template dasar dengan placeholder variabel'}
                              className="btn btn-sm px-2 flex items-center gap-1"
                              style={{ background:'var(--t-oranye-tx2)', color:'#fff', border:'none', fontSize:11 }}>
                              {generating === f.key
                                ? <RefreshCw size={11} className="animate-spin"/>
                                : <Wand2 size={11}/>}
                              {f.ada ? 'Buat ulang' : 'Buat'}
                            </button>
                            {f.ada && (
                              <button onClick={() => handleDownload(f)}
                                title="Unduh template - edit di Word/Excel lalu upload kembali"
                                className="btn btn-secondary btn-sm px-2 flex items-center gap-1"
                                style={{ fontSize:11 }}>
                                <Download size={11}/> DL
                              </button>
                            )}
                            {f.ada && f.tipe === 'docx' && (
                              <button onClick={() => handleConvertMarkers(f)}
                                title="Konversi marker [NAMA] → {{ var }} pada berkas template yang sudah ada"
                                className="btn btn-sm px-2 flex items-center gap-1"
                                style={{ background:'var(--t-cyan-kuat)', color:'#fff', border:'none', fontSize:11 }}>
                                <Code size={11}/> Konversi
                              </button>
                            )}
                          </div>
                          {/* Baris 2: Edit (WYSIWYG) + Upload */}
                          <div className="flex items-center gap-1 w-full">
                            <button
                              onClick={() => handleEditWithGenerate(f)}
                              disabled={generating === f.key}
                              title={f.ada
                                ? 'Buka editor WYSIWYG langsung di browser'
                                : 'Buat template default lalu buka editor WYSIWYG'}
                              className="btn btn-sm flex items-center gap-1 flex-1 justify-center"
                              style={{ background:'#4f46e5', color:'#fff', border:'none', fontSize:11 }}>
                              {generating === f.key
                                ? <RefreshCw size={11} className="animate-spin"/>
                                : <PenLine size={11}/>}
                              {f.ada ? 'Edit' : 'Edit (Buat Default)'}
                            </button>
                            <button onClick={() => setUnggahModal({ file: f, tersimpan: false })}
                              title={f.ada
                                ? 'Unggah berkas dari komputer — diperiksa & dipratinjau dulu sebelum mengganti templat'
                                : 'Unggah berkas template dari komputer'}
                              className="btn btn-primary btn-sm flex items-center gap-1 flex-1 justify-center"
                              style={{ fontSize:11 }}>
                              <Upload size={11}/>
                              Unggah
                            </button>
                          </div>
                          {/* Baris 3: Periksa + Riwayat */}
                          {f.ada && (
                            <div className="flex items-center gap-1 w-full">
                              {BISA_DIPERIKSA.includes(f.key) && (
                                <button onClick={() => setUnggahModal({ file: f, tersimpan: true })}
                                  title="Periksa templat aktif & lihat hasil cetak dengan data sungguhan"
                                  className="btn btn-secondary btn-sm flex items-center gap-1 flex-1 justify-center" style={{ fontSize:11 }}>
                                  <FileSearch size={11}/> Periksa
                                </button>
                              )}
                              <button onClick={() => setRiwayatModal(f)} title="Riwayat versi (unduh / kembalikan)"
                                className="btn btn-secondary btn-sm flex items-center gap-1 flex-1 justify-center" style={{ fontSize:11 }}>
                                <History size={11}/> Riwayat
                              </button>
                            </div>
                          )}
                          <div className="text-xs" style={{ color: f.ada ? 'var(--t-hijau-tx2)' : 'var(--t-oranye-tx2)', fontSize:10 }}>
                            {f.ada
                              ? <><CheckCircle size={9} style={{ display:'inline', marginRight:2 }}/>Berkas template aktif</>
                              : <><AlertCircle size={9} style={{ display:'inline', marginRight:2 }}/>Pakai kode (klik Edit untuk set default)</>
                            }
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs px-2 py-1 rounded" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                          Auto-generate
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Panduan alur edit template */}
      <div className="card p-4" style={{ borderLeft:'3px solid #4f46e5' }}>
        <h4 className="font-semibold text-xs mb-3 flex items-center gap-1" style={{ color:'#4f46e5' }}>
          <PenLine size={13}/> CARA EDIT TEMPLATE
        </h4>
        {/* Primary: WYSIWYG */}
        <div className="mb-3 p-3 rounded text-xs" style={{ background:'#ede9fe', color:'#3730a3', border:'1px solid #c4b5fd' }}>
          <div className="font-semibold mb-1 flex items-center gap-1">
            <PenLine size={11}/> Cara Utama - Edit Langsung di Browser
          </div>
          <div className="flex items-start gap-6" style={{ color:'#4f46e5' }}>
            <div className="flex items-center gap-2 flex-shrink-0">
              <div className="rounded-full w-5 h-5 flex items-center justify-center font-bold text-white flex-shrink-0" style={{ background:'#4f46e5', fontSize:10 }}>1</div>
              <div>
                <div className="font-semibold">Klik Edit</div>
                <div style={{ color:'#6d28d9' }}>Tombol <b style={{ background:'#4f46e5', color:'#fff', padding:'0 4px', borderRadius:2 }}>✏ Edit</b> di baris template.<br/>Jika belum ada berkas, sistem membuatnya otomatis.</div>
              </div>
            </div>
            <div style={{ color:'#a5b4fc', fontSize:16, alignSelf:'center' }}>→</div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <div className="rounded-full w-5 h-5 flex items-center justify-center font-bold text-white flex-shrink-0" style={{ background:'#4f46e5', fontSize:10 }}>2</div>
              <div>
                <div className="font-semibold">Edit di Browser</div>
                <div style={{ color:'#6d28d9' }}>Editor Word (.docx) atau Spreadsheet (.xlsx)<br/>langsung di halaman ini.</div>
              </div>
            </div>
            <div style={{ color:'#a5b4fc', fontSize:16, alignSelf:'center' }}>→</div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <div className="rounded-full w-5 h-5 flex items-center justify-center font-bold text-white flex-shrink-0" style={{ background:'#15803d', fontSize:10 }}>✓</div>
              <div>
                <div className="font-semibold">Simpan</div>
                <div style={{ color:'#6d28d9' }}>Klik <b>Simpan</b> di editor -<br/>template langsung aktif di server.</div>
              </div>
            </div>
          </div>
        </div>
        {/* Secondary: Manual */}
        <div className="p-2 rounded text-xs" style={{ background:'var(--c-surface2)', color:'var(--c-text2)', border:'1px solid var(--c-border)' }}>
          <div className="font-semibold mb-1" style={{ color:'var(--c-text)' }}>Cara Manual (Lanjutan) - untuk edit di Word/Excel desktop:</div>
          <div className="flex items-center gap-2">
            <span className="px-1 py-0 rounded text-white font-bold" style={{ background:'var(--t-oranye-tx2)', fontSize:10 }}>Buat</span>
            <span style={{ color:'var(--t-abu-tx3)' }}>→</span>
            <span className="px-1 py-0 rounded text-white font-bold" style={{ background:'var(--t-sky-tx)', fontSize:10 }}>DL</span>
            <span style={{ color:'var(--t-abu-tx3)' }}>→</span>
            <span>Edit di Word/Excel desktop — tulis penanda seperti <code>[Nama Pembeli]</code>, <code>[Volume Meranti 30-39]</code></span>
            <span style={{ color:'var(--t-abu-tx3)' }}>→</span>
            <span className="px-1 py-0 rounded text-white font-bold" style={{ background:'#15803d', fontSize:10 }}>Unggah</span>
            <span>(diperiksa + pratinjau data sungguhan sebelum disimpan)</span>
          </div>
          <div className="mt-1">Daftar semua penanda: tombol <b>Daftar Penanda (Word)</b>. Versi lama tersimpan otomatis — tombol <b>Riwayat</b> untuk mengembalikan.</div>
        </div>
        <div className="mt-2 text-xs p-2 rounded" style={{ background:'var(--t-kuning-bg3)', color:'#92400e' }}>
          <b>Tips:</b> Jangan hapus/ubah teks <code>{'{{ variabel }}'}</code> - diisi otomatis saat cetak. Ubah hanya format, font, warna, dan tata letak.
        </div>
      </div>

      <div className="card p-4">
        <h4 className="font-semibold text-xs mb-2" style={{ color:'var(--c-text2)' }}>KETERANGAN MODE</h4>
        <div className="grid grid-cols-3 gap-3 text-xs" style={{ color:'var(--c-text2)' }}>
          <div>
            <span className="font-semibold" style={{ color:'var(--t-hijau-tx2)' }}>Berkas</span> - Berkas fisik disimpan di server.
            Klik <b>Edit</b> untuk buka editor browser, atau <b>Unggah</b> untuk ganti file. Contoh: template LMKB Excel.
          </div>
          <div>
            <span className="font-semibold" style={{ color:'var(--t-oranye-tx2)' }}>Hybrid</span> - Sistem generate template dasar otomatis (sekali klik <b>Edit</b>), lalu dapat diedit di browser atau di Word/Excel desktop. File yang diupload/disimpan menjadi template aktif.
          </div>
          <div>
            <span className="font-semibold" style={{ color:'var(--t-ungu-kuat)' }}>Kode (Auto-generate)</span> - Dokumen dibuat
            langsung dari kode program. Format diatur via Konfigurasi Laporan.
          </div>
        </div>
      </div>
    </div>
  )
}

// ── TEMPLATE EDITOR - semua template ────────────────────────

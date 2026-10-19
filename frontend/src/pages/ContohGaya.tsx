/**
 * Contoh gaya antarmuka "perkakas kerja" (mengikuti pola RustGIS).
 *
 * Halaman ini PURWARUPA: datanya statis, tidak memanggil API, dan tidak
 * terhubung ke menu. Dibuka lewat /contoh-gaya untuk dibandingkan dengan
 * layar Penjualan yang sekarang sebelum memutuskan diterapkan atau dibuang.
 *
 * Empat hal yang dicontohkan:
 *   1. Pita perintah (ribbon) — tombol dikelompokkan dan diberi label grup,
 *      bukan deretan tombol kecil yang berebut tempat.
 *   2. Panel dok kiri yang bisa ditutup — filter dan ringkasan menetap di
 *      layar, tidak memanjangkan baris filter di atas tabel.
 *   3. Bar status bawah — TPK aktif, periode, baris terpilih, total volume.
 *   4. Pencarian perintah (Ctrl+K) — satu kotak untuk semua perintah.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Search, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Printer, Download,
  FileSpreadsheet, Trash2, Edit2, Filter, ChevronRight, ChevronDown, Package,
  ShoppingCart, ClipboardList, Layers, X, type LucideIcon } from 'lucide-react'
import { fmtVol, fmtInt, fmtTglSlash } from '../utils/fmt'

// ── palet purwarupa (netral abu-kebiruan + satu aksen) ──────────────────────
const W = {
  bar:     '#EEF1F5',   // pita & bar judul
  status:  '#F3F5F8',   // bar status
  kerja:   '#FFFFFF',   // area kerja
  panel:   '#FBFCFD',   // panel dok
  garis:   '#D9E0E8',
  teks:    '#2F3A48',
  teks2:   '#64748B',
  aksen:   '#1E3A5F',   // navy SIPUHH, dipakai seperti aksen biru RustGIS
  aksen2:  '#2563EB',
  sorot:   '#DCE8FA',
  sorot2:  '#CFE0FC',
  hangat:  '#B84A2C',   // tombol "Berkas", satu-satunya warna hangat
}

const BARIS = [
  { id: 'KB.C.7640551', dkb: 'DKB-0911-04', tgl: '2026-09-11', pembeli: 'CV. Berkah Taka Jaya', tpk: 'TPK Industri KM 41', btg: 24, vol: 47.75 },
  { id: 'KB.C.7203847', dkb: 'DKB-0903-02', tgl: '2026-09-03', pembeli: 'IUI PT. ITCI Kartika Utama', tpk: 'TPK Industri KM 41', btg: 15, vol: 31.20 },
  { id: 'KB.C.7203837', dkb: 'DKB-0902-01', tgl: '2026-09-02', pembeli: 'IUI PT. ITCI Kartika Utama', tpk: 'TPKO KM 1', btg: 17, vol: 35.04 },
  { id: 'KB.C.7198220', dkb: 'DKB-0828-06', tgl: '2026-08-28', pembeli: 'PT. Sumber Rimba Lestari', tpk: 'TPK Antara KM 88', btg: 31, vol: 62.80 },
  { id: 'KB.C.7198004', dkb: 'DKB-0826-03', tgl: '2026-08-26', pembeli: 'CV. Berkah Taka Jaya', tpk: 'TPK Antara KM 88', btg: 12, vol: 24.16 },
  { id: 'KB.C.7190771', dkb: 'DKB-0819-02', tgl: '2026-08-19', pembeli: 'PT. Sumber Rimba Lestari', tpk: 'TPK Industri KM 41', btg: 28, vol: 55.92 },
]

const PERINTAH = [
  ['Penjualan baru (SKSHHK)', 'Beranda › Tambah'],
  ['Cetak DKB', 'Beranda › Cetak'],
  ['Ekspor Excel daftar penjualan', 'Data › Ekspor'],
  ['Buka LHP', 'Data'],
  ['Laporan LMKB bulan ini', 'Laporan'],
  ['Rekap penjualan per pembeli', 'Laporan'],
  ['Daftar Kayu Diterima & Diperiksa', 'Laporan › Industri'],
  ['Pengaturan tanda tangan', 'Pengaturan'],
]

const TAB_PITA = ['Beranda', 'Data', 'Laporan', 'Alat', 'Pengaturan']

export default function ContohGaya() {
  const [tabPita, setTabPita] = useState('Beranda')
  const [panel, setPanel] = useState(true)
  const [pilih, setPilih] = useState(() => new Set(['KB.C.7640551']))
  const [cari, setCari] = useState(false)
  const [q, setQ] = useState('')
  const [grupBuka, setGrupBuka] = useState({ periode: true, pembeli: true, tpk: false })

  useEffect(() => {
    const tekan = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCari(v => !v) }
      if (e.key === 'Escape') setCari(false)
    }
    window.addEventListener('keydown', tekan)
    return () => window.removeEventListener('keydown', tekan)
  }, [])

  const total = useMemo(() => {
    const dipilih = BARIS.filter(b => pilih.has(b.id))
    const dasar = dipilih.length ? dipilih : BARIS
    return { btg: dasar.reduce((a, b) => a + b.btg, 0), vol: dasar.reduce((a, b) => a + b.vol, 0) }
  }, [pilih])

  const togglePilih = (id: string) => setPilih(s => {
    const baru = new Set(s)
    baru.has(id) ? baru.delete(id) : baru.add(id)
    return baru
  })

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column',
                  background: W.kerja, color: W.teks, fontSize: 13 }}>

      {/* ── bar judul ──────────────────────────────────────────────── */}
      <div style={{ height: 34, background: W.bar, borderBottom: `1px solid ${W.garis}`,
                    display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px' }}>
        <img src="/puhh-logo.png" alt="PUHH" style={{ width: 20, height: 20, objectFit: 'contain' }} />
        <b style={{ fontSize: 13 }}>PUHH&amp;IN</b>
        <div style={{ margin: '0 auto', color: W.teks2 }}>
          Penjualan SKSHHK <span style={{ color: W.teks2 }}>— 2026</span>
        </div>
        <button onClick={() => setCari(true)}
          style={{ display: 'flex', alignItems: 'center', gap: 6, height: 24, padding: '0 8px',
                   borderRadius: 5, border: `1px solid ${W.garis}`, background: W.kerja,
                   color: W.teks2, fontSize: 12 }}>
          <Search size={13} /> Cari perintah
          <kbd style={{ border: `1px solid ${W.garis}`, borderRadius: 4, padding: '0 4px',
                        fontSize: 11 }}>Ctrl+K</kbd>
        </button>
      </div>

      {/* ── pita: baris tab ────────────────────────────────────────── */}
      <div style={{ background: W.bar, display: 'flex', alignItems: 'flex-end', gap: 2,
                    padding: '0 8px', height: 30 }}>
        <button style={{ background: W.hangat, color: '#fff', height: 24, padding: '0 14px',
                         borderRadius: 4, fontWeight: 700, fontSize: 12, marginRight: 8 }}>
          Berkas
        </button>
        {TAB_PITA.map(t => (
          <button key={t} onClick={() => setTabPita(t)}
            style={{ height: 26, padding: '0 14px', fontSize: 12.5,
                     fontWeight: tabPita === t ? 700 : 500,
                     color: tabPita === t ? W.aksen : W.teks2,
                     background: tabPita === t ? W.kerja : 'transparent',
                     border: tabPita === t ? `1px solid ${W.garis}` : '1px solid transparent',
                     borderBottom: tabPita === t ? `1px solid ${W.kerja}` : '1px solid transparent',
                     borderRadius: '5px 5px 0 0' }}>
            {t}
          </button>
        ))}
      </div>

      {/* ── pita: isi perintah, dikelompokkan dan diberi label ─────── */}
      <div style={{ background: W.kerja, borderBottom: `1px solid ${W.garis}`,
                    display: 'flex', alignItems: 'stretch', padding: '6px 8px 0', gap: 0 }}>
        <Grup label="Navigasi">
          <TombolBesar ikon={ShoppingCart} teks={'Daftar\nPenjualan'} aktif />
          <Kolom>
            <TombolKecil ikon={RefreshCw} teks="Muat ulang" />
            <TombolKecil ikon={Filter} teks="Saring" />
            <TombolKecil ikon={Layers} teks="Kelompokkan" />
          </Kolom>
        </Grup>
        <Grup label="Tambah">
          <TombolBesar ikon={Plus} teks={'Penjualan\nBaru'} />
          <Kolom>
            <TombolKecil ikon={Edit2} teks="Ubah" />
            <TombolKecil ikon={Trash2} teks="Hapus" />
            <TombolKecil ikon={Package} teks="Tambah batang" />
          </Kolom>
        </Grup>
        <Grup label="Cetak & Ekspor">
          <TombolBesar ikon={Printer} teks={'Cetak\nDKB'} />
          <Kolom>
            <TombolKecil ikon={FileSpreadsheet} teks="Excel" />
            <TombolKecil ikon={Download} teks="Unduh DKB" />
            <TombolKecil ikon={ClipboardList} teks="Berita acara" />
          </Kolom>
        </Grup>
        <Grup label="Periksa" akhir>
          <Kolom>
            <TombolKecil ikon={Search} teks="Cek stok batang" />
            <TombolKecil ikon={ClipboardList} teks="Riwayat perubahan" />
          </Kolom>
        </Grup>
      </div>

      {/* ── badan: panel dok + area kerja ──────────────────────────── */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>

        {panel && (
          <aside style={{ width: 252, background: W.panel, borderRight: `1px solid ${W.garis}`,
                          display: 'flex', flexDirection: 'column' }}>
            <div style={{ height: 28, display: 'flex', alignItems: 'center', gap: 6,
                          padding: '0 8px', borderBottom: `1px solid ${W.garis}` }}>
              <b style={{ fontSize: 12 }}>Penyaring</b>
              <button onClick={() => setPanel(false)} style={{ marginLeft: 'auto', color: W.teks2 }}
                title="Tutup panel"><X size={13} /></button>
            </div>
            <div style={{ overflow: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <GrupPanel label="Periode" buka={grupBuka.periode}
                onToggle={() => setGrupBuka(g => ({ ...g, periode: !g.periode }))}>
                <Baris label="Dari" nilai="01/08/2026" />
                <Baris label="Sampai" nilai="30/09/2026" />
              </GrupPanel>
              <GrupPanel label="Pembeli" buka={grupBuka.pembeli}
                onToggle={() => setGrupBuka(g => ({ ...g, pembeli: !g.pembeli }))}>
                {['CV. Berkah Taka Jaya', 'IUI PT. ITCI Kartika Utama', 'PT. Sumber Rimba Lestari']
                  .map(p => <Centang key={p} teks={p} />)}
              </GrupPanel>
              <GrupPanel label="TPK" buka={grupBuka.tpk}
                onToggle={() => setGrupBuka(g => ({ ...g, tpk: !g.tpk }))}>
                {['TPK Antara KM 88', 'TPK Industri KM 41', 'TPKO KM 1']
                  .map(p => <Centang key={p} teks={p} />)}
              </GrupPanel>

              <div style={{ marginTop: 4, borderTop: `1px solid ${W.garis}`, paddingTop: 8 }}>
                <div style={{ fontSize: 11, color: W.teks2, marginBottom: 4 }}>RINGKASAN TAMPIL</div>
                <Ringkas label="Dokumen" nilai={fmtInt(BARIS.length)} />
                <Ringkas label="Batang" nilai={fmtInt(BARIS.reduce((a, b) => a + b.btg, 0))} />
                <Ringkas label="Volume (m³)" nilai={fmtVol(BARIS.reduce((a, b) => a + b.vol, 0))} tebal />
              </div>
            </div>
          </aside>
        )}

        <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {/* tab dokumen */}
          <div style={{ height: 28, background: W.bar, borderBottom: `1px solid ${W.garis}`,
                        display: 'flex', alignItems: 'center', gap: 4, padding: '0 6px' }}>
            {!panel && (
              <button onClick={() => setPanel(true)} title="Buka panel penyaring"
                style={{ color: W.teks2, marginRight: 4 }}><PanelLeftOpen size={14} /></button>
            )}
            {panel && (
              <button onClick={() => setPanel(false)} title="Tutup panel penyaring"
                style={{ color: W.teks2, marginRight: 4 }}><PanelLeftClose size={14} /></button>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 22, padding: '0 10px',
                          background: W.kerja, border: `1px solid ${W.garis}`, borderBottom: 'none',
                          borderRadius: '5px 5px 0 0', fontSize: 12, fontWeight: 600 }}>
              <ShoppingCart size={12} style={{ color: W.aksen }} /> Penjualan 2026
            </div>
            <button style={{ color: W.teks2, padding: '0 6px' }} title="Tab baru"><Plus size={13} /></button>
          </div>

          {/* tabel */}
          <div style={{ flex: 1, overflow: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ position: 'sticky', top: 0, background: W.bar }}>
                  {['', 'No. SKSHHK', 'No. DKB', 'Tanggal', 'Pembeli', 'TPK', 'Batang', 'Volume (m³)']
                    .map((h, i) => (
                      <th key={h || i}
                        style={{ textAlign: i >= 6 ? 'right' : 'left', fontWeight: 600, fontSize: 11.5,
                                 color: W.teks2, padding: '5px 8px', whiteSpace: 'nowrap',
                                 borderBottom: `1px solid ${W.garis}` }}>{h}</th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {BARIS.map(b => {
                  const aktif = pilih.has(b.id)
                  return (
                    <tr key={b.id} onClick={() => togglePilih(b.id)}
                      style={{ background: aktif ? W.sorot : 'transparent', cursor: 'default' }}>
                      <td style={{ ...sel, width: 26 }}>
                        <input type="checkbox" readOnly checked={aktif} />
                      </td>
                      <td style={{ ...sel, fontFamily: 'ui-monospace, monospace', fontWeight: 600,
                                   color: W.aksen }}>{b.id}</td>
                      <td style={{ ...sel, fontFamily: 'ui-monospace, monospace', color: W.teks2 }}>{b.dkb}</td>
                      <td style={sel}>{fmtTglSlash(b.tgl)}</td>
                      <td style={sel}>{b.pembeli}</td>
                      <td style={{ ...sel, color: W.teks2 }}>{b.tpk}</td>
                      <td style={{ ...sel, textAlign: 'right', fontFamily: 'ui-monospace, monospace' }}>{fmtInt(b.btg)}</td>
                      <td style={{ ...sel, textAlign: 'right', fontFamily: 'ui-monospace, monospace',
                                   fontWeight: 600 }}>{fmtVol(b.vol)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </main>
      </div>

      {/* ── bar status ─────────────────────────────────────────────── */}
      <div style={{ height: 24, background: W.status, borderTop: `1px solid ${W.garis}`,
                    display: 'flex', alignItems: 'center', gap: 16, padding: '0 10px',
                    fontSize: 11.5, color: W.teks2 }}>
        <span>TPK: <b style={{ color: W.teks }}>Semua</b></span>
        <span>Periode: <b style={{ color: W.teks }}>01/08/2026 – 30/09/2026</b></span>
        <span>Terpilih: <b style={{ color: W.teks }}>{pilih.size}</b> dari {BARIS.length}</span>
        <span>Batang: <b style={{ color: W.teks }}>{fmtInt(total.btg)}</b></span>
        <span>Volume: <b style={{ color: W.teks }}>{fmtVol(total.vol)} m³</b></span>
        <span style={{ marginLeft: 'auto' }}>purwarupa gaya — data contoh</span>
      </div>

      {/* ── pencarian perintah (Ctrl+K) ────────────────────────────── */}
      {cari && (
        <div onClick={() => setCari(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.35)',
                   display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 110 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ width: 520, background: W.kerja, border: `1px solid ${W.garis}`, borderRadius: 8,
                     boxShadow: '0 12px 32px rgba(15,23,42,.18)', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px',
                          borderBottom: `1px solid ${W.garis}` }}>
              <Search size={15} style={{ color: W.teks2 }} />
              <input autoFocus value={q} onChange={e => setQ(e.target.value)}
                placeholder="Ketik perintah atau nama layar…"
                style={{ flex: 1, border: 'none', outline: 'none', fontSize: 14 }} />
              <kbd style={{ border: `1px solid ${W.garis}`, borderRadius: 4, padding: '1px 5px',
                            fontSize: 11, color: W.teks2 }}>Esc</kbd>
            </div>
            <div style={{ maxHeight: 290, overflow: 'auto' }}>
              {PERINTAH.filter(([t]) => t.toLowerCase().includes(q.toLowerCase())).map(([t, jalur], i) => (
                <div key={t}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px',
                           background: i === 0 ? W.sorot2 : 'transparent' }}>
                  <ChevronRight size={13} style={{ color: W.teks2 }} />
                  <span style={{ fontWeight: 600 }}>{t}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 11.5, color: W.teks2 }}>{jalur}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const sel = { padding: '4px 8px', borderBottom: `1px solid ${W.garis}`, whiteSpace: 'nowrap' }

function Grup({ label, children, akhir }: { label: string; children: ReactNode; akhir?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '0 10px',
                  borderRight: akhir ? 'none' : `1px solid ${W.garis}` }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', minHeight: 62 }}>{children}</div>
      <div style={{ textAlign: 'center', fontSize: 10.5, color: W.teks2, padding: '2px 0 4px' }}>{label}</div>
    </div>
  )
}

function Kolom({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>{children}</div>
}

function TombolBesar({ ikon: Ikon, teks, aktif }: { ikon: LucideIcon; teks: string; aktif?: boolean }) {
  return (
    <button style={{ width: 64, display: 'flex', flexDirection: 'column', alignItems: 'center',
                     gap: 3, padding: '5px 2px', borderRadius: 5, fontSize: 11, lineHeight: 1.15,
                     whiteSpace: 'pre-line',
                     background: aktif ? W.sorot : 'transparent',
                     border: `1px solid ${aktif ? W.sorot2 : 'transparent'}` }}>
      <Ikon size={20} style={{ color: W.aksen }} />
      {teks}
    </button>
  )
}

function TombolKecil({ ikon: Ikon, teks }: { ikon: LucideIcon; teks: string }) {
  return (
    <button style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px',
                     borderRadius: 4, fontSize: 11.5, color: W.teks, background: 'transparent' }}>
      <Ikon size={13} style={{ color: W.aksen2 }} /> {teks}
    </button>
  )
}

function GrupPanel({ label, buka, onToggle, children }: { label: string; buka: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div>
      <button onClick={onToggle}
        style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%',
                 fontSize: 11.5, fontWeight: 700, color: W.teks, marginBottom: 4 }}>
        {buka ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {label}
      </button>
      {buka && <div style={{ paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 3 }}>{children}</div>}
    </div>
  )
}

function Baris({ label, nilai }: { label: string; nilai: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      <span style={{ color: W.teks2, width: 48 }}>{label}</span>
      <span style={{ flex: 1, border: `1px solid ${W.garis}`, borderRadius: 4, padding: '2px 6px',
                     background: W.kerja }}>{nilai}</span>
    </div>
  )
}

function Centang({ teks }: { teks: string }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      <input type="checkbox" defaultChecked /> {teks}
    </label>
  )
}

function Ringkas({ label, nilai, tebal }: { label: string; nilai: ReactNode; tebal?: boolean }) {
  return (
    <div style={{ display: 'flex', fontSize: 12, padding: '1px 0' }}>
      <span style={{ color: W.teks2 }}>{label}</span>
      <span style={{ marginLeft: 'auto', fontFamily: 'ui-monospace, monospace',
                     fontWeight: tebal ? 700 : 500 }}>{nilai}</span>
    </div>
  )
}

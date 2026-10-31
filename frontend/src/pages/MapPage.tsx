import { useEffect, useRef, useState, useCallback, useMemo, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'
import {
  RefreshCw, Layers, Upload, Search, X, LineChart as LineIcon, Table2,
  Maximize2, ZoomIn, Ruler, Package, ShoppingCart, Map as MapIcon, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import * as L from 'leaflet'
import { LineChart, Line, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import api from '../utils/api'
import { fmtVol, fmtInt } from '../utils/fmt'
import { tahunOptions } from '../utils/tahun'
import { usePitaHalaman } from '../components/PitaPerintah'
import KpiStrip from '../components/KpiStrip'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import TabelAtribut from '../components/TabelAtribut'

import type { Rec } from '../types/data'
import { tinggiVh } from '../utils/tinggi'
/* Fix leaflet default icon */
delete (L.Icon.Default.prototype as unknown as Rec)._getIconUrl
L.Icon.Default.mergeOptions({
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
})

/* ── Metrik monitoring ─────────────────────────────────────── */
interface Metrik { label: string; vol: string; btg: string; base: string; ikon: LucideIcon; ramp: string[] }
const METRICS: Record<string, Metrik> = {
  ukur: { label: 'Realisasi Pengukuran', vol: 'ukur_vol', btg: 'ukur_btg', base: '#d97706', ikon: Ruler,        ramp: ['#fef3c7','#fde68a','#fbbf24','#f59e0b','#b45309'] },
  lhp:  { label: 'Realisasi LHP',         vol: 'lhp_vol',  btg: 'lhp_btg',  base: '#2563eb', ikon: Package,      ramp: ['#dbeafe','#bfdbfe','#93c5fd','#3b82f6','#1d4ed8'] },
  jual: { label: 'Realisasi Penjualan',   vol: 'jual_vol', btg: 'jual_btg', base: '#16a34a', ikon: ShoppingCart, ramp: ['#dcfce7','#bbf7d0','#86efac','#22c55e','#15803d'] },
}
const BASEMAP: Record<string, { label: string; url: string; attr: string }> = {
  topo: { label: 'Topografi', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', attr: 'Esri Topographic' },
  sat:  { label: 'Satelit',   url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: 'Esri Satellite' },
  osm:  { label: 'OpenStreetMap', url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap' },
}
// Warna sorotan pilihan — padanan cyan ArcGIS
const WARNA_PILIH = '#00a8ff'
// lapisan satu petak + warna isinya (dipakai ulang saat sorotan pilihan berubah)
type LapisPetak = L.GeoJSON & { _isi?: string }

const SKALA_LABEL_BAWAAN = 25000
const SKALA_LABEL: { nilai: number; teks: string }[] = [
  { nilai: 50000, teks: '1 : 50.000' },
  { nilai: 25000, teks: '1 : 25.000' },
  { nilai: 10000, teks: '1 : 10.000' },
  { nilai: 5000,  teks: '1 : 5.000' },
  { nilai: 0,     teks: 'Selalu (berat)' },
]
// Batas label yang tampil bersamaan; di atas ini peta melambat walau skala sudah pas.
const MAKS_LABEL = 400
type Fitur = { f: Rec; k: string }
const norm = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '')

export default function MapPage() {
  const mapEl    = useRef<HTMLDivElement>(null)
  const mapRef   = useRef<L.Map | null>(null)
  const layerRef = useRef<L.FeatureGroup | null>(null)
  const baseRef  = useRef<Record<string, L.TileLayer>>({})
  const lyrPetak = useRef(new Map<string, LapisPetak>())   // kunci baris → layer leaflet
  const selRef   = useRef(new Set<string>())
  const [geo, setGeo]       = useState<Rec | null>(null)   // {geojson, petak_key, count}
  const [mon, setMon]       = useState<Rec>({})     // petak agg keyed by norm
  const [metric, setMetric] = useState('ukur')
  const [tahun, setTahun]   = useState('')     // '' = semua tahun
  const [loading, setLoading] = useState(true)
  const [q, setQ]           = useState('')     // search petak
  const [blok, setBlok]     = useState('')     // filter blok
  const [basemap, setBasemap] = useState('topo')
  const [showPetak, setShowPetak]   = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  // Skala referensi label: label hanya tampil bila peta sudah di-zoom sampai penyebut skala ini (0 = selalu).
  const [skalaLabel, setSkalaLabel] = useState<number>(() => {
    const v = Number(localStorage.getItem('sipuhh_gis_skala_label') ?? SKALA_LABEL_BAWAAN)
    return Number.isFinite(v) ? v : SKALA_LABEL_BAWAAN
  })
  useEffect(() => { localStorage.setItem('sipuhh_gis_skala_label', String(skalaLabel)) }, [skalaLabel])
  const [showChart, setShowChart]   = useState(false)
  const [showTabel, setShowTabel]   = useState(true)
  const [tinggiPeta, setTinggiPeta] = useState(() => Math.round(window.innerHeight * 0.42))
  const [sel, setSel] = useState(() => new Set<string>())
  const TAHUN_OPT = tahunOptions()

  // Blok dari geojson (_blok) + fallback data monitoring.
  const blokList = useMemo(() => {
    const s = new Set<string>()
    if (geo?.geojson) geo.geojson.features.forEach((f: Rec) => { const b = f.properties?._blok; if (b != null && b !== '') s.add(String(b)) })
    Object.values(mon).forEach(r => { if (r.kode_blok && r.kode_blok !== '-') s.add(r.kode_blok) })
    return [...s].sort()
  }, [geo, mon])

  // Fitur yang ditampilkan (filter blok + search), dengan kunci = urutan asli di geojson.
  const shown = useMemo(() => {
    if (!geo?.geojson) return []
    const key = geo.petak_key
    const kw = q.trim().toLowerCase()
    return geo.geojson.features.map((f: Rec, i: number): Fitur => ({ f, k: String(i) })).filter(({ f }: Fitur) => {
      const nm = String(f.properties?.[key] ?? '')
      const rec = mon[norm(nm)]
      const fblok = f.properties?._blok != null && f.properties._blok !== '' ? String(f.properties._blok) : (rec?.kode_blok || '')
      if (blok && fblok !== blok) return false
      if (kw && !nm.toLowerCase().includes(kw)) return false
      return true
    })
  }, [geo, mon, blok, q])

  // Baris tabel atribut — satu baris per petak yang tampil di peta.
  const rows = useMemo(() => {
    if (!geo?.geojson) return []
    const key = geo.petak_key
    return shown.map(({ f, k }: Fitur) => {
      const nm = String(f.properties?.[key] ?? '-')
      const rec = mon[norm(nm)] || {}
      const fblok = f.properties?._blok != null && f.properties._blok !== '' ? String(f.properties._blok) : (rec.kode_blok || '')
      return {
        _k: k, petak: nm, blok: fblok,
        luas: geo.luas_key ? f.properties?.[geo.luas_key] : null,
        ukur_vol: rec.ukur_vol || 0, ukur_btg: rec.ukur_btg || 0,
        lhp_vol:  rec.lhp_vol  || 0, lhp_btg:  rec.lhp_btg  || 0,
        jual_vol: rec.jual_vol || 0, jual_btg: rec.jual_btg || 0,
      }
    })
  }, [shown, mon, geo])

  /* ── Init map + basemaps ── */
  useEffect(() => {
    if (mapRef.current) return
    if (!mapEl.current) return
    // preferCanvas: ribuan poligon digambar di satu kanvas, bukan elemen SVG per petak.
    const map = L.map(mapEl.current, { center: [-0.5, 116.9], zoom: 9, preferCanvas: true })
    Object.entries(BASEMAP).forEach(([k, b]) => {
      baseRef.current[k] = L.tileLayer(b.url, { maxZoom: 19, attribution: b.attr })
    })
    baseRef.current.topo.addTo(map)
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map)
    mapRef.current = map
    setTimeout(() => map.invalidateSize(), 200)
  }, [])

  /* ── Ganti peta dasar dari panel Isi Peta ── */
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    Object.entries(baseRef.current).forEach(([k, lyr]) => {
      if (k === basemap) { if (!map.hasLayer(lyr)) lyr.addTo(map) }
      else if (map.hasLayer(lyr)) map.removeLayer(lyr)
    })
  }, [basemap])

  /* ── Ukuran peta berubah (geser pemisah / tabel dibuka-tutup) ── */
  useEffect(() => { mapRef.current?.invalidateSize() }, [tinggiPeta, showTabel])

  /* ── Load geojson + monitoring ── */
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [g, m] = await Promise.all([
        api.get('/gis/petak-geojson'),
        api.get('/gis/monitoring', { params: tahun ? { tahun } : {} }),
      ])
      setGeo(g.data)
      setMon(m.data.petak || {})
    } catch {} finally { setLoading(false) }
  }, [tahun])
  useEffect(() => { load() }, [load])

  const gayaFitur = useCallback((k: string, warnaIsi?: string): L.PathOptions => selRef.current.has(k)
    ? { color: WARNA_PILIH, weight: 3.5, fillColor: warnaIsi, fillOpacity: 0.85 }
    : { color: '#334155', weight: 1, fillColor: warnaIsi, fillOpacity: 0.7 }, [])

  /* ── Label petak: hanya yang lolos skala referensi, berada di viewport, dan ≤ MAKS_LABEL ── */
  const perbaruLabel = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    let zoomCukup = showLabels
    if (zoomCukup && skalaLabel > 0) {
      // Penyebut skala Leaflet: meter per piksel × 3779,5 (piksel 0,2646 mm).
      const lat = map.getCenter().lat
      const mPerPx = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, map.getZoom())
      zoomCukup = mPerPx * 3779.5 <= skalaLabel
    }
    const batas = map.getBounds()
    let n = 0
    lyrPetak.current.forEach(lyr => {
      const tampil = zoomCukup && n < MAKS_LABEL && lyr.getBounds().intersects(batas)
      if (tampil) {
        n++
        if (!lyr.isTooltipOpen()) lyr.openTooltip()
      } else if (lyr.isTooltipOpen()) lyr.closeTooltip()
    })
  }, [showLabels, skalaLabel])

  /* ── Render choropleth ── */
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (layerRef.current) { map.removeLayer(layerRef.current); layerRef.current = null }
    lyrPetak.current = new Map()
    if (!geo?.geojson || !showPetak || !shown.length) return

    const M = METRICS[metric]
    const key = geo.petak_key
    const valOf = (feat: Rec) => {
      const rec = mon[norm(feat.properties?.[key])]
      return rec ? (rec[M.vol] || 0) : 0
    }
    const maxV = Math.max(1, ...shown.map(({ f }: Fitur) => valOf(f)))
    const color = (v: any) => {
      if (v <= 0) return '#e5e7eb'
      const t = v / maxV
      const i = t > 0.8 ? 4 : t > 0.6 ? 3 : t > 0.4 ? 2 : t > 0.2 ? 1 : 0
      return M.ramp[i]
    }

    const group = L.featureGroup()
    shown.forEach(({ f, k }: Fitur) => {
      const isi = color(valOf(f))
      const lyr: LapisPetak = L.geoJSON(f as GeoJSON.GeoJsonObject, { style: () => gayaFitur(k, isi) })
      const rec = mon[norm(f.properties?.[key])] || {}
      const nama = f.properties?.[key] ?? '-'
      const luas = geo.luas_key ? f.properties?.[geo.luas_key] : null
      // Label TIDAK permanen di sini; perbaruiLabel() yang membukanya sesuai skala & viewport.
      lyr.bindTooltip(String(nama), { direction: 'center', className: 'petak-label', sticky: true })
      lyr.bindPopup(`
        <div style="font-family:sans-serif;min-width:190px">
          <div style="font-weight:700;font-size:13px;margin-bottom:2px">Petak ${nama}</div>
          <div style="font-size:11px;color:#64748b;margin-bottom:6px">${rec.kode_blok || ''}${luas != null && luas !== '' ? ` · Luas: ${luas}` : ''}</div>
          <table style="font-size:12px;border-collapse:collapse;width:100%">
            <tr><td style="color:#d97706">● Pengukuran</td><td style="text-align:right"><b>${fmtVol(rec.ukur_vol||0)}</b> m³ / ${fmtInt(rec.ukur_btg||0)} btg</td></tr>
            <tr><td style="color:#2563eb">● LHP</td><td style="text-align:right"><b>${fmtVol(rec.lhp_vol||0)}</b> m³ / ${fmtInt(rec.lhp_btg||0)} btg</td></tr>
            <tr><td style="color:#16a34a">● Penjualan</td><td style="text-align:right"><b>${fmtVol(rec.jual_vol||0)}</b> m³ / ${fmtInt(rec.jual_btg||0)} btg</td></tr>
          </table>
        </div>`)
      lyr.on({
        // Klik petak = pilih baris di tabel atribut (Ctrl = tambah/kurangi pilihan)
        click: e => {
          const tambah = e.originalEvent?.ctrlKey || e.originalEvent?.metaKey
          setSel(s => {
            const baru = new Set(tambah ? s : [])
            if (tambah && s.has(k)) baru.delete(k); else baru.add(k)
            return baru
          })
        },
        mouseover: e => e.target.setStyle({ weight: 3, color: selRef.current.has(k) ? WARNA_PILIH : '#0f172a' }),
        mouseout:  e => e.target.setStyle(gayaFitur(k, isi)),
      })
      lyr._isi = isi
      lyrPetak.current.set(k, lyr)
      group.addLayer(lyr)
    })
    group.addTo(map)
    layerRef.current = group
    try { map.fitBounds(group.getBounds(), { padding: [20, 20] }) } catch {}
    perbaruLabel()
  }, [shown, mon, metric, showPetak, geo, gayaFitur, perbaruLabel])

  useEffect(() => { perbaruLabel() }, [perbaruLabel])
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    map.on('moveend zoomend', perbaruLabel)
    return () => { map.off('moveend zoomend', perbaruLabel) }
  }, [perbaruLabel])

  /* ── Sorot petak terpilih tanpa membangun ulang lapisan ── */
  useEffect(() => {
    selRef.current = sel
    lyrPetak.current.forEach((lyr, k) => {
      lyr.setStyle(gayaFitur(k, lyr._isi))
      if (sel.has(k)) lyr.bringToFront()
    })
  }, [sel, gayaFitur])

  // Pilihan yang petaknya hilang dari filter dibuang.
  useEffect(() => {
    setSel(s => {
      const ada = new Set(rows.map((r: Rec) => r._k))
      const baru = new Set([...s].filter(k => ada.has(k)))
      return baru.size === s.size ? s : baru
    })
  }, [rows])

  const perbesarKe = useCallback((kunci: string[]) => {
    const map = mapRef.current
    if (!map) return
    const g = L.featureGroup(kunci.map(k => lyrPetak.current.get(k)).filter((l): l is LapisPetak => !!l))
    try { map.fitBounds(g.getBounds(), { padding: [30, 30], maxZoom: 15 }) } catch {}
  }, [])
  const perbesarSemua = () => {
    try { if (mapRef.current && layerRef.current) mapRef.current.fitBounds(layerRef.current.getBounds(), { padding: [20, 20] }) } catch {}
  }

  const M = METRICS[metric]
  const hasGeo = geo?.geojson && geo.count > 0

  // Data chart: top petak by metrik (dari fitur yang ditampilkan).
  const chartData = useMemo(() => rows
    .map((r: Rec) => ({ petak: r.petak, vol: r[M.vol] }))
    .filter((d: Rec) => d.vol > 0).sort((a: Rec, b: Rec) => b.vol - a.vol).slice(0, 12), [rows, M])

  const total = useMemo(() => rows.reduce((s: Rec, r: Rec) => ({
    ukur: s.ukur + r.ukur_vol, lhp: s.lhp + r.lhp_vol, jual: s.jual + r.jual_vol,
  }), { ukur: 0, lhp: 0, jual: 0 }), [rows])

  /* ── Pita perintah ── */
  usePitaHalaman([
    { label: 'Navigasi',
      utama: { ikon: Maximize2, teks: 'Perbesar\nsemua', aksi: perbesarSemua, nonaktif: !hasGeo },
      kecil: [
        { ikon: ZoomIn, teks: 'Ke terpilih', aksi: () => perbesarKe([...sel]), nonaktif: !sel.size },
        { ikon: X, teks: 'Hapus pilihan', aksi: () => setSel(new Set()), nonaktif: !sel.size },
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: load },
      ] },
    { label: 'Simbologi',
      render: (
        <div style={{ display: 'flex', gap: 2 }}>
          {Object.entries(METRICS).map(([k, m]) => {
            const Ikon = m.ikon
            return (
              <button key={k} onClick={() => setMetric(k)} title={m.label}
                style={{ width: 72, height: 54, display: 'flex', flexDirection: 'column',
                         alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: 6,
                         fontSize: 10.5, lineHeight: 1.1, color: 'var(--c-text)',
                         background: metric === k ? 'var(--c-side-active)' : 'transparent',
                         border: `1px solid ${metric === k ? 'var(--c-border)' : 'transparent'}` }}>
                <Ikon size={20} style={{ color: m.base }} />
                {m.label.replace('Realisasi ', '')}
              </button>
            )
          })}
        </div>
      ) },
    { label: 'Tampilan',
      utama: { ikon: Table2, teks: 'Tabel\natribut', aktif: showTabel, aksi: () => setShowTabel(v => !v) },
      kecil: [
        { ikon: LineIcon, teks: showChart ? 'Sembunyikan grafik' : 'Grafik top petak', aksi: () => setShowChart(v => !v) },
        { ikon: Layers, teks: showLabels ? 'Sembunyikan label' : 'Tampilkan label', aksi: () => setShowLabels(v => !v) },
      ] },
  ], [metric, sel, showTabel, showChart, showLabels, hasGeo, load])

  /* ── Panel Isi Peta (Contents pane) ── */
  usePanelSamping(
    <>
      <GrupPanel label="Isi peta">
        <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--c-text)' }}>
          <input type="checkbox" checked={showPetak} onChange={e => setShowPetak(e.target.checked)} />
          <b>Batas petak</b>
        </label>
        <div style={{ paddingLeft: 20, fontSize: 11, color: 'var(--c-text2)' }}>
          <div style={{ marginBottom: 3 }}>{M.label} (m³)</div>
          <div className="flex items-center gap-1">
            {M.ramp.map((c: string, i: number) => <span key={i} style={{ width: 16, height: 10, background: c, display: 'inline-block', border: '1px solid #33415533' }} />)}
          </div>
          <div className="flex items-center gap-1 mt-1">
            <span style={{ width: 16, height: 10, background: '#e5e7eb', display: 'inline-block', border: '1px solid #33415533' }} /> tidak ada data
          </div>
          <div className="flex items-center gap-1 mt-1">
            <span style={{ width: 16, height: 10, display: 'inline-block', border: `2px solid ${WARNA_PILIH}` }} /> terpilih
          </div>
        </div>
        <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--c-text2)', paddingLeft: 20 }}>
          <input type="checkbox" checked={showLabels} onChange={e => setShowLabels(e.target.checked)} /> Label petak
        </label>
        <div style={{ paddingLeft: 20, fontSize: 11, color: 'var(--c-text2)' }} className="flex items-center gap-1.5 mt-1">
          Muncul pada skala
          <select className="input" style={{ height: 24, fontSize: 11, padding: '0 4px' }} value={skalaLabel}
            disabled={!showLabels} onChange={e => setSkalaLabel(Number(e.target.value))}>
            {SKALA_LABEL.map(s => <option key={s.nilai} value={s.nilai}>{s.teks}</option>)}
          </select>
        </div>
        <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--c-text)', marginTop: 4 }}>Peta dasar</div>
        {Object.entries(BASEMAP).map(([k, b]) => (
          <label key={k} className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--c-text2)', paddingLeft: 6 }}>
            <input type="radio" name="basemap" checked={basemap === k} onChange={() => setBasemap(k)} /> {b.label}
          </label>
        ))}
      </GrupPanel>

      <GrupPanel label="Penyaring" aktif={[tahun, blok, q].filter(Boolean).length}>
        <select className="input" value={tahun} onChange={e => setTahun(e.target.value)}>
          <option value="">Semua tahun</option>
          {TAHUN_OPT.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <select className="input" value={blok} onChange={e => setBlok(e.target.value)}>
          <option value="">Semua blok</option>
          {blokList.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <div className="relative">
          <Search size={13} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--c-text3)' }} />
          <input className="input" style={{ paddingLeft: 26, width: '100%' }} placeholder="Cari petak…"
            value={q} onChange={e => setQ(e.target.value)} />
        </div>
      </GrupPanel>

      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Petak tampil" nilai={fmtInt(rows.length)} />
        <RingkasPanel label="Terpilih" nilai={fmtInt(sel.size)} />
        <RingkasPanel label="Pengukuran" nilai={`${fmtVol(total.ukur)} m³`} />
        <RingkasPanel label="LHP" nilai={`${fmtVol(total.lhp)} m³`} />
        <RingkasPanel label="Penjualan" nilai={`${fmtVol(total.jual)} m³`} tebal />
      </GrupPanel>
    </>,
    [showPetak, showLabels, skalaLabel, basemap, tahun, blok, q, blokList, metric, rows.length, sel.size, total])

  useStatusHalaman(
    `${fmtInt(rows.length)} petak · ${fmtInt(sel.size)} terpilih · ${M.label}`,
    [rows.length, sel.size, metric])

  // Geser pemisah peta ↔ tabel atribut
  const mulaiGeser = (e: ReactMouseEvent) => {
    e.preventDefault()
    const y0 = e.clientY, h0 = tinggiPeta
    const gerak = (ev: MouseEvent) => setTinggiPeta(Math.max(180, Math.min(window.innerHeight - 160, h0 + ev.clientY - y0)))
    const lepas = () => { window.removeEventListener('mousemove', gerak); window.removeEventListener('mouseup', lepas) }
    window.addEventListener('mousemove', gerak)
    window.addEventListener('mouseup', lepas)
  }

  const kolom = useMemo(() => [
    { kunci: 'petak', label: 'Petak', lebar: 100 },
    { kunci: 'blok',  label: 'Blok', lebar: 170 },
    geo?.luas_key && { kunci: 'luas', label: 'Luas', lebar: 80, num: true },
    { kunci: 'ukur_vol', label: 'Ukur (m³)', lebar: 100, num: true, format: fmtVol, jumlah: true, labelJumlah: 'Ukur' },
    { kunci: 'ukur_btg', label: 'Ukur (batang)', lebar: 85, num: true, format: fmtInt },
    { kunci: 'lhp_vol',  label: 'LHP (m³)', lebar: 100, num: true, format: fmtVol, jumlah: true, labelJumlah: 'LHP' },
    { kunci: 'lhp_btg',  label: 'LHP (batang)', lebar: 85, num: true, format: fmtInt },
    { kunci: 'jual_vol', label: 'Jual (m³)', lebar: 100, num: true, format: fmtVol, jumlah: true, labelJumlah: 'Jual' },
    { kunci: 'jual_btg', label: 'Jual (batang)', lebar: 85, num: true, format: fmtInt },
  ].filter(Boolean), [geo])

  return (
    <div className="space-y-0">
      <KpiStrip className="mb-2" memuat={loading} items={[
        { label: 'Petak Tampil', ikon: MapIcon, warna: 'var(--c-accent2)', nilai: fmtInt(rows.length), sub: `${fmtInt(sel.size)} terpilih` },
        { label: 'Pengukuran', warna: '#d97706', nilai: `${fmtVol(total.ukur)} m³` },
        { label: 'LHP', warna: '#2563eb', nilai: `${fmtVol(total.lhp)} m³` },
        { label: 'Penjualan', warna: '#16a34a', nilai: `${fmtVol(total.jual)} m³` },
      ]} />
      <div className="card overflow-hidden relative" style={{ height: showTabel ? tinggiPeta : tinggiVh(230), minHeight: 300 }}>
        <div ref={mapEl} style={{ position: 'absolute', inset: 0 }} />

        {/* Chart overlay (line) — di dalam view */}
        {hasGeo && showChart && (
          <div className="absolute z-[500] top-3 right-3 rounded-lg" style={{ width: 360, background: 'rgba(255,255,255,.95)', boxShadow: '0 2px 12px rgba(0,0,0,.18)' }}>
            <div className="flex items-center justify-between px-3 pt-2" style={{ color: '#0f172a' }}>
              <span className="text-xs font-bold">{M.label} — Top {chartData.length} Petak (m³)</span>
              <button onClick={() => setShowChart(false)} style={{ color: '#64748b' }} title="Sembunyikan"><X size={14} /></button>
            </div>
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height={170}>
                <LineChart data={chartData} margin={{ top: 8, right: 14, bottom: 4, left: -8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" />
                  <XAxis dataKey="petak" tick={{ fontSize: 9, fill: '#64748b' }} interval={0} angle={-32} textAnchor="end" height={44} />
                  <YAxis tick={{ fontSize: 10, fill: '#64748b' }} width={40} />
                  <RTooltip formatter={(v) => [`${fmtVol(v)} m³`, M.label]} />
                  <Line type="monotone" dataKey="vol" stroke={M.base} strokeWidth={2.5} dot={{ r: 3, fill: M.base }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="px-3 pb-3 pt-1 text-xs" style={{ color: '#64748b' }}>Belum ada data pada filter ini.</div>
            )}
          </div>
        )}

        {/* No geojson state */}
        {!loading && !hasGeo && (
          <div className="absolute inset-0 z-[500] flex items-center justify-center" style={{ background: 'rgba(248,250,252,.85)' }}>
            <div className="text-center card p-6 max-w-sm">
              <Upload size={34} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
              <div className="font-bold text-sm mb-1" style={{ color: 'var(--c-text)' }}>Batas petak belum diupload</div>
              <p className="text-xs mb-3" style={{ color: 'var(--c-text2)' }}>
                Unggah file <b>GeoJSON</b> batas petak di Master Data untuk menampilkan peta monitoring.
              </p>
              <Link to="/master" className="btn btn-primary btn-sm"><Layers size={13} /> Buka Master Data</Link>
            </div>
          </div>
        )}
      </div>

      {showTabel && (
        <>
          <div onMouseDown={mulaiGeser} title="Geser untuk mengubah tinggi peta"
            style={{ height: 8, cursor: 'row-resize', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ width: 40, height: 3, borderRadius: 2, background: 'var(--c-border2)' }} />
          </div>
          <TabelAtribut
            chip={[
              { label: 'Tahun', nilai: tahun, hapus: () => setTahun('') },
              { label: 'Blok', nilai: blok, hapus: () => setBlok('') },
              { label: 'Cari petak', nilai: q, hapus: () => setQ('') },
            ]} bersihkan={() => { setTahun(''); setBlok(''); setQ('') }}
           
            judul={`Batas petak — ${fmtInt(rows.length)} fitur`}
            kolom={kolom} baris={rows} kunciBaris="_k"
            terpilih={sel} onPilih={setSel}
            onKlikGanda={r => perbesarKe([r._k])}
            memuat={loading} kosong={hasGeo ? 'Tidak ada petak pada penyaring ini' : 'Batas petak belum diupload'}
            tinggi={Math.max(160, window.innerHeight - tinggiPeta - 330)}
            alatTambahan={
              <button className="ta-alat" title="Perbesar peta ke petak terpilih"
                disabled={!sel.size} onClick={() => perbesarKe([...sel])}>
                <ZoomIn size={14} /><span>Perbesar ke terpilih</span>
              </button>
            }
            keteranganKaki={<span style={{ color: 'var(--c-text3)' }}>Klik ganda baris = perbesar ke petak</span>}
          />
        </>
      )}
    </div>
  )
}

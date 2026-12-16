import { useEffect, useRef, useState, useCallback, useMemo, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'
import {
  RefreshCw, Layers, Upload, Search, X, LineChart as LineIcon, Table2, Tag,
  Maximize2, ZoomIn, Ruler, Package, ShoppingCart, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { LineChart, Line, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import api from '../utils/api'
import { fmtVol, fmtInt } from '../utils/fmt'
import { escHtml } from '../utils/htmlAman'
import { tahunOptions } from '../utils/tahun'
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
const WARNA_KOSONG = '#e5e7eb'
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
  const [showTabel, setShowTabel]   = useState(false)   // peta dulu; tabel atribut = laci bawah
  const [panelLapisan, setPanelLapisan] = useState(false)
  const [tinggiPeta, setTinggiPeta] = useState(() => Math.round(window.innerHeight * 0.42))
  const [sel, setSel] = useState(() => new Set<string>())
  const TAHUN_OPT = tahunOptions()

  // Semua blok master (yang belum ada realisasi ikut tampil) + blok di geojson/data yang tak ada di master.
  const [blokMaster, setBlokMaster] = useState<string[]>([])
  useEffect(() => {
    api.get('/master/dropdown').then(r => setBlokMaster((r.data?.blok || []).map((b: Rec) => String(b.value)))).catch(() => {})
  }, [])

  // Blok tiap fitur: _blok geojson → blok data realisasinya → blok terbanyak di berkas batas petak
  // yang sama (_src), supaya petak tanpa realisasi tidak hilang saat disaring per blok.
  const blokFitur = useMemo(() => {
    const hasil: string[] = []
    if (!geo?.geojson) return hasil
    const key = geo.petak_key
    const hitung = new Map<string, Map<string, number>>()
    geo.geojson.features.forEach((f: Rec, i: number) => {
      const pr = f.properties || {}
      const b = pr._blok != null && pr._blok !== '' ? String(pr._blok) : (mon[norm(pr[key])]?.kode_blok || '')
      hasil[i] = b && b !== '-' ? b : ''
      if (hasil[i]) {
        const m = hitung.get(String(pr._src)) ?? new Map<string, number>()
        m.set(hasil[i], (m.get(hasil[i]) || 0) + 1)
        hitung.set(String(pr._src), m)
      }
    })
    geo.geojson.features.forEach((f: Rec, i: number) => {
      if (hasil[i]) return
      const m = hitung.get(String(f.properties?._src))
      if (m) hasil[i] = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]
    })
    return hasil
  }, [geo, mon])

  const blokList = useMemo(() => [...new Set([...blokMaster, ...blokFitur.filter(Boolean)])].sort(), [blokMaster, blokFitur])

  // Fitur yang ditampilkan (filter blok + search), dengan kunci = urutan asli di geojson.
  const shown = useMemo(() => {
    if (!geo?.geojson) return []
    const key = geo.petak_key
    const kw = q.trim().toLowerCase()
    return geo.geojson.features.map((f: Rec, i: number): Fitur => ({ f, k: String(i) })).filter(({ f }: Fitur, i: number) => {
      const nm = String(f.properties?.[key] ?? '')
      if (blok && blokFitur[i] !== blok) return false
      if (kw && !nm.toLowerCase().includes(kw)) return false
      return true
    })
  }, [geo, blokFitur, blok, q])

  // Baris tabel atribut — satu baris per petak yang tampil di peta.
  const rows = useMemo(() => {
    if (!geo?.geojson) return []
    const key = geo.petak_key
    return shown.map(({ f, k }: Fitur) => {
      const nm = String(f.properties?.[key] ?? '-')
      const rec = mon[norm(nm)] || {}
      return {
        _k: k, petak: nm, blok: blokFitur[Number(k)] || '',
        luas: geo.luas_key ? f.properties?.[geo.luas_key] : null,
        ukur_vol: rec.ukur_vol || 0, ukur_btg: rec.ukur_btg || 0,
        lhp_vol:  rec.lhp_vol  || 0, lhp_btg:  rec.lhp_btg  || 0,
        jual_vol: rec.jual_vol || 0, jual_btg: rec.jual_btg || 0,
      }
    })
  }, [shown, mon, geo, blokFitur])

  /* ── Init map + basemaps ── */
  useEffect(() => {
    if (mapRef.current) return
    if (!mapEl.current) return
    // preferCanvas: ribuan poligon digambar di satu kanvas, bukan elemen SVG per petak.
    const map = L.map(mapEl.current, { center: [-0.5, 116.9], zoom: 9, preferCanvas: true, zoomControl: false })
    Object.entries(BASEMAP).forEach(([k, b]) => {
      baseRef.current[k] = L.tileLayer(b.url, { maxZoom: 19, attribution: b.attr })
    })
    baseRef.current.topo.addTo(map)
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map)
    L.control.zoom({ position: 'bottomright' }).addTo(map)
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
  // Dipanggil dari effect render lewat ref: mengubah skala/label tidak boleh membangun ulang poligon.
  const perbaruRef = useRef(perbaruLabel)
  perbaruRef.current = perbaruLabel

  // Nilai metrik terbesar di antara petak yang tampil (skala warna + legenda).
  const maxMetrik = useMemo(() => {
    if (!geo?.geojson) return 1
    const key = geo.petak_key
    const vol = METRICS[metric].vol
    return Math.max(1, ...shown.map(({ f }: Fitur) => mon[norm(f.properties?.[key])]?.[vol] || 0))
  }, [geo, shown, mon, metric])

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
    const color = (v: any) => {
      if (v <= 0) return WARNA_KOSONG
      const t = v / maxMetrik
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
      lyr.bindTooltip(escHtml(nama), { direction: 'center', className: 'petak-label', sticky: true })
      lyr.bindPopup(`
        <div style="font-family:sans-serif;min-width:190px">
          <div style="font-weight:700;font-size:13px;margin-bottom:2px">Petak ${escHtml(nama)}</div>
          <div style="font-size:11px;color:#64748b;margin-bottom:6px">${escHtml(blokFitur[Number(k)] || rec.kode_blok || '')}${luas != null && luas !== '' ? ` · Luas: ${escHtml(luas)}` : ''}</div>
          <table style="font-size:12px;border-collapse:collapse;width:100%">
            <tr><td style="color:#d97706">● Pengukuran</td><td style="text-align:right"><b>${fmtVol(rec.ukur_vol||0)}</b> m³ / ${fmtInt(rec.ukur_btg||0)} batang</td></tr>
            <tr><td style="color:#2563eb">● LHP</td><td style="text-align:right"><b>${fmtVol(rec.lhp_vol||0)}</b> m³ / ${fmtInt(rec.lhp_btg||0)} batang</td></tr>
            <tr><td style="color:#16a34a">● Penjualan</td><td style="text-align:right"><b>${fmtVol(rec.jual_vol||0)}</b> m³ / ${fmtInt(rec.jual_btg||0)} batang</td></tr>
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
    perbaruRef.current()
  }, [shown, mon, metric, showPetak, geo, gayaFitur, maxMetrik, blokFitur])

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

  const aktifFilter = [tahun, blok, q].filter(Boolean).length
  const nama = (k: string) => METRICS[k].label.replace('Realisasi ', '')
  const volTerpilih = useMemo(
    () => rows.reduce((a: number, r: Rec) => a + (sel.has(r._k) ? (r[M.vol] || 0) : 0), 0),
    [rows, sel, M])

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
    <div>
      <div className="card overflow-hidden relative" style={{ height: showTabel ? tinggiPeta : tinggiVh(238), minHeight: 340, isolation: 'isolate' }}>
        <div ref={mapEl} style={{ position: 'absolute', inset: 0 }} />
        {loading && <div className="ld-bar" style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 600 }} />}

        {/* Kiri atas: pilih metrik (sekaligus total) + penyaring */}
        <div style={{ position: 'absolute', top: 10, left: 10, right: 56, zIndex: 500, display: 'flex', flexWrap: 'wrap', gap: 8, pointerEvents: 'none' }}>
          <div className="gis-kartu gis-seg" style={{ pointerEvents: 'auto' }}>
            {Object.entries(METRICS).map(([k, m]) => (
              <button key={k} aria-pressed={metric === k} onClick={() => setMetric(k)} title={m.label}>
                <span><i style={{ width: 8, height: 8, borderRadius: 2, background: m.base, display: 'inline-block' }} />{nama(k)}</span>
                <b>{fmtVol(total[k])} m³</b>
              </button>
            ))}
          </div>
          <div className="gis-kartu" style={{ pointerEvents: 'auto', display: 'flex', alignItems: 'center', gap: 6, padding: 6 }}>
            <div className="relative">
              <Search size={13} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--c-text3)' }} />
              <input className="input" style={{ paddingLeft: 26, width: 140 }} placeholder="Cari petak…"
                value={q} onChange={e => setQ(e.target.value)} />
            </div>
            <select className="input" style={{ width: 126 }} value={tahun} onChange={e => setTahun(e.target.value)} title="Tahun">
              <option value="">Semua tahun</option>
              {TAHUN_OPT.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <select className="input" style={{ width: 150 }} value={blok} onChange={e => setBlok(e.target.value)} title="Blok">
              <option value="">Semua blok</option>
              {blokList.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
            {aktifFilter > 0 && (
              <button className="gis-alat" title="Hapus penyaring" aria-label="Hapus penyaring"
                onClick={() => { setTahun(''); setBlok(''); setQ('') }}><X size={14} /></button>
            )}
          </div>
        </div>

        {/* Kanan atas: alat */}
        <div className="gis-kartu" style={{ position: 'absolute', top: 10, right: 10, zIndex: 500, display: 'flex', flexDirection: 'column', gap: 2, padding: 3 }}>
          <Alat ikon={Maximize2} judul="Perbesar ke semua petak" aksi={perbesarSemua} nonaktif={!hasGeo} />
          <Alat ikon={Tag} judul={showLabels ? 'Sembunyikan label petak' : 'Tampilkan label petak'} aksi={() => setShowLabels(v => !v)} aktif={showLabels} />
          <Alat ikon={Layers} judul="Peta dasar & label" aksi={() => setPanelLapisan(v => !v)} aktif={panelLapisan} />
          <Alat ikon={LineIcon} judul="Grafik petak teratas" aksi={() => setShowChart(v => !v)} aktif={showChart} />
          <Alat ikon={Table2} judul={showTabel ? 'Tutup tabel atribut' : 'Buka tabel atribut'} aksi={() => setShowTabel(v => !v)} aktif={showTabel} />
          <Alat ikon={RefreshCw} judul="Muat ulang" aksi={load} />
        </div>

        {/* Peta dasar & label */}
        {panelLapisan && (
          <div className="gis-kartu" style={{ position: 'absolute', top: 10, right: 52, zIndex: 500, width: 252, padding: 10, fontSize: 12, color: 'var(--c-text)' }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Peta dasar</div>
            <div className="gis-seg" style={{ padding: 0, marginBottom: 10 }}>
              {Object.entries(BASEMAP).map(([k, b]) => (
                <button key={k} aria-pressed={basemap === k} onClick={() => setBasemap(k)}
                  style={{ minWidth: 0, flex: 1, alignItems: 'center', padding: '4px 6px', fontSize: 11 }}>{b.label}</button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 cursor-pointer" style={{ marginBottom: 8 }}>
              <input type="checkbox" checked={showPetak} onChange={e => setShowPetak(e.target.checked)} /> Batas petak
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showLabels} onChange={e => setShowLabels(e.target.checked)} /> Label petak
            </label>
            <div className="flex items-center gap-1.5" style={{ marginTop: 6, paddingLeft: 20, color: 'var(--c-text2)', fontSize: 11 }}>
              Skala
              <select className="input" style={{ height: 24, fontSize: 11, padding: '0 4px', flex: 1 }} value={skalaLabel}
                disabled={!showLabels} onChange={e => setSkalaLabel(Number(e.target.value))}>
                {SKALA_LABEL.map(s => <option key={s.nilai} value={s.nilai}>{s.teks}</option>)}
              </select>
            </div>
          </div>
        )}

        {/* Kiri bawah: legenda */}
        {hasGeo && showPetak && (
          <div className="gis-kartu" style={{ position: 'absolute', left: 10, bottom: 34, zIndex: 500, padding: '6px 8px', fontSize: 11, color: 'var(--c-text2)' }}>
            <div style={{ fontWeight: 700, color: 'var(--c-text)', marginBottom: 4 }}>{nama(metric)} (m³)</div>
            <div className="flex items-center" style={{ gap: 0 }}>
              {M.ramp.map((c: string, i: number) => <span key={i} style={{ width: 24, height: 9, background: c, display: 'inline-block' }} />)}
            </div>
            <div className="flex justify-between" style={{ marginTop: 2 }}>
              <span>0</span><span>{fmtVol(maxMetrik)}</span>
            </div>
            <div className="flex items-center gap-3" style={{ marginTop: 4 }}>
              <span className="flex items-center gap-1"><span style={{ width: 10, height: 9, background: WARNA_KOSONG, display: 'inline-block', border: '1px solid #33415533' }} />tanpa data</span>
              <span className="flex items-center gap-1"><span style={{ width: 10, height: 9, display: 'inline-block', border: `2px solid ${WARNA_PILIH}` }} />terpilih</span>
            </div>
          </div>
        )}

        {/* Bawah tengah: ringkasan pilihan */}
        {sel.size > 0 && (
          <div className="gis-kartu" style={{ position: 'absolute', left: '50%', bottom: 34, transform: 'translateX(-50%)', zIndex: 500,
                                              display: 'flex', alignItems: 'center', gap: 8, padding: '3px 4px 3px 12px', fontSize: 12, color: 'var(--c-text)' }}>
            <span><b>{fmtInt(sel.size)}</b> petak terpilih · <b>{fmtVol(volTerpilih)}</b> m³ {nama(metric).toLowerCase()}</span>
            <Alat ikon={ZoomIn} judul="Perbesar ke petak terpilih" aksi={() => perbesarKe([...sel])} />
            <Alat ikon={X} judul="Hapus pilihan" aksi={() => setSel(new Set())} />
          </div>
        )}

        {/* Grafik petak teratas */}
        {hasGeo && showChart && (
          <div className="gis-kartu" style={{ position: 'absolute', zIndex: 500, top: 64, right: 52, width: 340 }}>
            <div className="flex items-center justify-between px-3 pt-2" style={{ color: 'var(--c-text)' }}>
              <span className="text-xs font-bold">{nama(metric)} — {chartData.length} petak teratas (m³)</span>
              <button onClick={() => setShowChart(false)} style={{ color: 'var(--c-text3)' }} title="Sembunyikan"><X size={14} /></button>
            </div>
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height={170}>
                <LineChart data={chartData} margin={{ top: 8, right: 14, bottom: 4, left: -8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--c-border)" />
                  <XAxis dataKey="petak" tick={{ fontSize: 11, fill: 'var(--c-text2)' }} interval={0} angle={-32} textAnchor="end" height={44} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--c-text2)' }} width={40} />
                  <RTooltip formatter={(v) => [`${fmtVol(v)} m³`, M.label]} />
                  <Line type="monotone" dataKey="vol" stroke={M.base} strokeWidth={2.5} dot={{ r: 3, fill: M.base }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="px-3 pb-3 pt-1 text-xs" style={{ color: 'var(--c-text2)' }}>Belum ada data pada penyaring ini.</div>
            )}
          </div>
        )}

        {/* Belum ada batas petak */}
        {!loading && !hasGeo && (
          <div className="absolute inset-0 z-[700] flex items-center justify-center" style={{ background: 'color-mix(in srgb, var(--c-bg) 85%, transparent)' }}>
            <div className="text-center card p-6 max-w-sm">
              <Upload size={34} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
              <div className="font-bold text-sm mb-1" style={{ color: 'var(--c-text)' }}>Batas petak belum diunggah</div>
              <p className="text-xs mb-3" style={{ color: 'var(--c-text2)' }}>
                Unggah berkas <b>GeoJSON</b> batas petak di Master Data untuk menampilkan peta monitoring.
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
            memuat={loading} kosong={hasGeo ? 'Tidak ada petak pada penyaring ini' : 'Batas petak belum diunggah'}
            tinggi={Math.max(100, window.innerHeight - tinggiPeta - 372)}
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

function Alat({ ikon: Ikon, judul, aksi, aktif, nonaktif }: {
  ikon: LucideIcon; judul: string; aksi: () => void; aktif?: boolean; nonaktif?: boolean }) {
  return (
    <button className="gis-alat" title={judul} aria-label={judul} aria-pressed={aktif} disabled={nonaktif} onClick={aksi}>
      <Ikon size={16} />
    </button>
  )
}

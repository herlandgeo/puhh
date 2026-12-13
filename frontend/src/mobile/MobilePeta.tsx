import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Download, Layers, LocateFixed, Tag, Plus, Minus } from 'lucide-react'
import { gisGet, metaGet } from './store'
import { pullMasters, type Progres } from './sync'
import { BilahProgres } from './MobileApp'
import { escHtml } from '../utils/htmlAman'
import { fmtTglSlashJam, fmtVol, fmtInt } from '../utils/fmt'
import type { Rec } from '../types/data'

// Isi sama dengan Peta desktop (pages/MapPage.tsx): batas petak diwarnai realisasi Pengukuran/LHP/Penjualan,
// dari /gis/petak-geojson + /gis/monitoring yang disimpan saat sinkron (jalan tanpa sinyal).
const METRIK = {
  ukur: { label: 'Ukur', vol: 'ukur_vol', btg: 'ukur_btg', ramp: ['#fef3c7', '#fde68a', '#fbbf24', '#f59e0b', '#b45309'] },
  lhp:  { label: 'LHP',  vol: 'lhp_vol',  btg: 'lhp_btg',  ramp: ['#dbeafe', '#bfdbfe', '#93c5fd', '#3b82f6', '#1d4ed8'] },
  jual: { label: 'Jual', vol: 'jual_vol', btg: 'jual_btg', ramp: ['#dcfce7', '#bbf7d0', '#86efac', '#22c55e', '#15803d'] },
} as const
type KunciMetrik = keyof typeof METRIK
const BASEMAP = [
  { label: 'Topografi', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', attr: 'Esri' },
  { label: 'Satelit',   url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: 'Esri' },
  { label: 'OSM',       url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap' },
]
const WARNA_KOSONG = '#e5e7eb'
const ZOOM_LABEL = 14      // label petak hanya pada zoom ini ke atas …
const MAKS_LABEL = 40      // … paling banyak sekian sekaligus (tiap label = satu elemen DOM; lebih banyak = HP tersendat)
const LEBAR_LABEL = 48     // … dan hanya untuk petak yang di layar selebar ini (px) supaya label tidak bertumpuk
const norm = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '')

export default function MobilePeta({ online }: { online: boolean }) {
  const elRef    = useRef<HTMLDivElement>(null)
  const mapRef   = useRef<L.Map | null>(null)
  const baseRef  = useRef<L.TileLayer | null>(null)
  const petakRef = useRef<L.GeoJSON | null>(null)
  const gpsRef   = useRef<{ marker: L.CircleMarker; circle: L.Circle } | null>(null)
  const watchRef = useRef<number | null>(null)
  const followRef = useRef(false)
  const [geo, setGeo] = useState<Rec | null>(null)
  const [mon, setMon] = useState<Rec>({})
  const [metrik, setMetrik] = useState<KunciMetrik>('ukur')
  const [blok, setBlok] = useState('')
  const [dasar, setDasar] = useState(() => Number(localStorage.getItem('sipuhh_hp_basemap') || 0) % BASEMAP.length)
  const [follow, setFollow] = useState(false)
  const [labels, setLabels] = useState(() => localStorage.getItem('sipuhh_hp_label') === '1')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [progres, setProgres] = useState<Progres | null>(null)
  useEffect(() => { followRef.current = follow }, [follow])

  const muatCache = async () => {
    const [g, m, last] = await Promise.all([gisGet('petak'), gisGet('monitoring'), metaGet('last_pull')])
    setGeo(g?.geojson?.geojson ? g.geojson : null)
    setMon(m?.geojson || {})
    setInfo(g?.geojson?.count ? `${fmtInt(g.geojson.count)} petak · sinkron ${last ? fmtTglSlashJam(last) : '-'}`
      : 'Peta belum diunduh. Ketuk Unduh saat ada sinyal.')
  }

  // init peta
  useEffect(() => {
    if (mapRef.current || !elRef.current) return
    // preferCanvas: semua petak digambar di satu kanvas, jauh lebih ringan daripada SVG per petak.
    const map = L.map(elRef.current, { center: [-0.5, 116.9], zoom: 9, zoomControl: false, preferCanvas: true })
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map)
    mapRef.current = map
    muatCache()
    startGps()
    return () => { if (watchRef.current != null) navigator.geolocation?.clearWatch(watchRef.current); map.remove(); mapRef.current = null }
  }, [])

  // peta dasar
  useEffect(() => {
    const map = mapRef.current; if (!map) return
    baseRef.current?.remove()
    const b = BASEMAP[dasar]
    // updateWhenZooming false + keepBuffer kecil: lebih sedikit unduhan ubin saat digeser/zoom di HP.
    baseRef.current = L.tileLayer(b.url, { maxZoom: 19, attribution: b.attr, updateWhenZooming: false, keepBuffer: 1 }).addTo(map)
    baseRef.current.bringToBack()
    try { localStorage.setItem('sipuhh_hp_basemap', String(dasar)) } catch {}
  }, [dasar])

  const blokFitur = (f: Rec) => String(f.properties?._blok || mon[norm(f.properties?._petak)]?.kode_blok || '')

  const blokList = useMemo(() => {
    const s = new Set<string>()
    ;(geo?.geojson?.features || []).forEach((f: Rec) => {
      const b = f.properties?._blok || mon[norm(f.properties?._petak)]?.kode_blok
      if (b && b !== '-') s.add(String(b))
    })
    return [...s].sort()
  }, [geo, mon])

  // Nilai terbesar metrik (skala warna) dari petak yang tampil.
  const maks = useMemo(() => {
    const M = METRIK[metrik]
    return Math.max(1, ...(geo?.geojson?.features || [])
      .filter((f: Rec) => !blok || blokFitur(f) === blok)
      .map((f: Rec) => Number(mon[norm(f.properties?._petak)]?.[M.vol]) || 0))
  }, [geo, mon, metrik, blok]) // eslint-disable-line react-hooks/exhaustive-deps

  const gaya = (f?: GeoJSON.Feature): L.PathOptions => {
    const M = METRIK[metrik]
    const v = Number(mon[norm(f?.properties?._petak)]?.[M.vol]) || 0
    const t = v / maks
    const isi = v <= 0 ? WARNA_KOSONG : M.ramp[t > 0.8 ? 4 : t > 0.6 ? 3 : t > 0.4 ? 2 : t > 0.2 ? 1 : 0]
    return { color: '#334155', weight: 1, fillColor: isi, fillOpacity: 0.65 }
  }

  const perbaruLabel = () => {
    const map = mapRef.current, lyr = petakRef.current; if (!map || !lyr) return
    const tampil = labels && map.getZoom() >= ZOOM_LABEL
    const batas = map.getBounds()
    let n = 0
    lyr.eachLayer(l => {
      const p = l as L.Polygon
      let buka = false
      if (tampil && n < MAKS_LABEL) {
        const b = p.getBounds()
        if (b.intersects(batas)) {
          const lebar = map.latLngToContainerPoint(b.getNorthEast()).x - map.latLngToContainerPoint(b.getSouthWest()).x
          buka = lebar >= LEBAR_LABEL
        }
      }
      if (buka) { n++; if (!p.isTooltipOpen()) p.openTooltip() } else if (p.isTooltipOpen()) p.closeTooltip()
    })
  }
  const labelRef = useRef(perbaruLabel)
  labelRef.current = perbaruLabel
  useEffect(() => {
    const map = mapRef.current; if (!map) return
    const f = () => labelRef.current()
    map.on('moveend', f)
    return () => { map.off('moveend', f) }
  }, [])
  useEffect(() => {
    perbaruLabel()
    try { localStorage.setItem('sipuhh_hp_label', labels ? '1' : '0') } catch {}
  }, [labels]) // eslint-disable-line react-hooks/exhaustive-deps

  // Bangun lapisan petak hanya saat data/blok berubah; ganti metrik cukup setStyle.
  useEffect(() => {
    const map = mapRef.current; if (!map) return
    petakRef.current?.remove(); petakRef.current = null
    if (!geo?.geojson) return
    const lyr = L.geoJSON(geo.geojson, {
      filter: f => !blok || blokFitur(f as Rec) === blok,
      style: gaya,
      onEachFeature: (f, l) => {
        const nama = f.properties?._petak ?? '-'
        l.bindTooltip(escHtml(nama), { direction: 'center', className: 'petak-lbl' })
        // Isi popup disusun saat dibuka saja (ribuan petak → hemat memori).
        l.bindPopup(() => {
          const r = mon[norm(nama)] || {}
          const luas = f.properties?._luas
          const brs = (Object.keys(METRIK) as KunciMetrik[]).map(k => {
            const M = METRIK[k]
            return `<tr><td style="color:${M.ramp[4]}">● ${M.label}</td><td style="text-align:right"><b>${fmtVol(r[M.vol] || 0)}</b> m³ / ${fmtInt(r[M.btg] || 0)} batang</td></tr>`
          }).join('')
          return `<div style="font-size:12px;min-width:200px"><div style="font-weight:700;font-size:13px">Petak ${escHtml(nama)}</div>
            <div style="color:#64748b;margin-bottom:6px">${escHtml(blokFitur(f as Rec))}${luas != null && luas !== '' ? ` · Luas ${escHtml(luas)}` : ''}</div>
            <table style="width:100%;border-collapse:collapse">${brs}</table></div>`
        })
      },
    }).addTo(map)
    petakRef.current = lyr
    try { map.fitBounds(lyr.getBounds(), { padding: [24, 24], maxZoom: 15 }) } catch {}
    labelRef.current()
  }, [geo, mon, blok]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { petakRef.current?.setStyle(gaya as L.StyleFunction) }, [metrik, maks]) // eslint-disable-line react-hooks/exhaustive-deps

  const startGps = () => {
    if (!navigator.geolocation) return
    watchRef.current = navigator.geolocation.watchPosition(
      pos => {
        const { latitude, longitude, accuracy } = pos.coords
        const map = mapRef.current; if (!map) return
        const ll: L.LatLngTuple = [latitude, longitude]
        if (!gpsRef.current) {
          const marker = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map)
          const circle = L.circle(ll, { radius: accuracy || 20, color: '#2563eb', weight: 1, fillOpacity: .1 }).addTo(map)
          gpsRef.current = { marker, circle }
        } else {
          gpsRef.current.marker.setLatLng(ll)
          gpsRef.current.circle.setLatLng(ll).setRadius(accuracy || 20)
        }
        if (followRef.current) map.setView(ll, Math.max(map.getZoom(), 16))
      },
      err => setInfo(i => i.split(' · GPS')[0] + ' · GPS: ' + err.message),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
    )
  }

  const unduh = async () => {
    if (!online) { setInfo('Tidak ada jaringan untuk mengunduh'); return }
    setBusy(true)
    try { await pullMasters(setProgres); await muatCache() }
    catch (e) { setInfo('Gagal unduh: ' + (e?.message || 'galat')) }
    finally { setBusy(false); setProgres(null) }
  }

  const ikuti = () => {
    const m = mapRef.current, g = gpsRef.current
    const baru = !follow
    setFollow(baru)
    if (baru && m && g) m.setView(g.marker.getLatLng(), 17)
    if (baru && !g) setInfo(i => i.split(' · GPS')[0] + ' · GPS: menunggu posisi…')
  }

  const M = METRIK[metrik]
  return (
    <div style={{ position: 'relative', height: '100%' }}>
      <div ref={elRef} style={{ position: 'absolute', inset: 0 }} />
      <div style={ov.atas}>
        <div style={ov.seg} role="group" aria-label="Warna petak menurut">
          {(Object.keys(METRIK) as KunciMetrik[]).map(k => (
            <button key={k} type="button" aria-pressed={metrik === k} style={{ ...ov.segBtn, ...(metrik === k ? ov.segAktif : {}) }}
              onClick={() => setMetrik(k)}>{METRIK[k].label}</button>
          ))}
        </div>
        {blokList.length > 0 && (
          <select value={blok} onChange={e => setBlok(e.target.value)} aria-label="Saring blok" style={ov.pilih}>
            <option value="">Semua blok</option>
            {blokList.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        )}
      </div>
      <div style={ov.kanan}>
        <button type="button" style={ov.ikon} onClick={unduh} disabled={busy} aria-label="Unduh peta" title="Unduh peta">
          <Download size={20} aria-hidden className={busy ? 'hp-putar' : undefined} />
        </button>
        <button type="button" style={ov.ikon} onClick={() => setDasar(d => (d + 1) % BASEMAP.length)}
          aria-label={`Peta dasar: ${BASEMAP[dasar].label}`} title={BASEMAP[dasar].label}><Layers size={20} aria-hidden /></button>
        <button type="button" style={{ ...ov.ikon, ...(labels ? ov.ikonAktif : {}) }} aria-pressed={labels} onClick={() => setLabels(v => !v)}
          aria-label="Label petak" title="Label petak"><Tag size={20} aria-hidden /></button>
        <button type="button" style={{ ...ov.ikon, ...(follow ? ov.ikonAktif : {}) }} aria-pressed={follow} onClick={ikuti}
          aria-label="Ikuti posisi GPS" title="Ikuti GPS"><LocateFixed size={20} aria-hidden /></button>
        <button type="button" style={ov.ikon} aria-label="Perbesar" onClick={() => mapRef.current?.zoomIn()}><Plus size={20} aria-hidden /></button>
        <button type="button" style={ov.ikon} aria-label="Perkecil" onClick={() => mapRef.current?.zoomOut()}><Minus size={20} aria-hidden /></button>
      </div>
      {progres && <div style={ov.progres}><BilahProgres p={progres} /></div>}
      <div style={ov.bawah} role="status">
        <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginBottom: info ? 4 : 0 }}>
          <span style={{ marginRight: 4 }}>{M.label} (m³):</span>
          <i style={{ ...ov.kotak, background: WARNA_KOSONG }} /> 0
          {M.ramp.map(c => <i key={c} style={{ ...ov.kotak, background: c }} />)} {fmtVol(maks)}
          <span style={{ marginLeft: 'auto', opacity: .8 }}>{BASEMAP[dasar].label}</span>
        </div>
        {info}
      </div>
    </div>
  )
}

// CSS label petak (sekali).
if (typeof document !== 'undefined' && !document.getElementById('petak-lbl-css')) {
  const st = document.createElement('style'); st.id = 'petak-lbl-css'
  st.textContent = '.petak-lbl{background:rgba(255,255,255,.75);border:0;box-shadow:none;color:#0f172a;font-size:11px;font-weight:700;padding:0 3px;border-radius:3px;white-space:nowrap}.petak-lbl:before{display:none}'
  document.head.appendChild(st)
}

const gelap = 'rgba(15,32,56,.88)'
const ov: Record<string, CSSProperties> = {
  atas:   { position: 'absolute', top: 8, left: 8, right: 62, zIndex: 500, display: 'flex', gap: 6, flexWrap: 'wrap' },
  seg:    { display: 'flex', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,.3)' },
  segBtn: { minHeight: 44, padding: '0 14px', border: 0, background: gelap, color: 'rgba(255,255,255,.8)', fontSize: 13, fontWeight: 600 },
  segAktif: { background: '#2563eb', color: '#fff' },
  pilih:  { minHeight: 44, maxWidth: 170, borderRadius: 10, border: 0, padding: '0 8px', background: gelap, color: '#fff', fontSize: 13, boxShadow: '0 1px 4px rgba(0,0,0,.3)' },
  kanan:  { position: 'absolute', top: 8, right: 8, zIndex: 500, display: 'flex', flexDirection: 'column', gap: 6 },
  ikon:   { width: 46, height: 46, borderRadius: 10, border: 0, background: gelap, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 4px rgba(0,0,0,.35)' },
  ikonAktif: { background: '#2563eb' },
  bawah:  { position: 'absolute', bottom: 26, left: 8, right: 8, zIndex: 500, background: gelap, color: '#fff', padding: '6px 10px', borderRadius: 8, fontSize: 11.5 },
  progres: { position: 'absolute', top: 60, left: 8, right: 62, zIndex: 600, borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,.35)' },
  kotak:  { display: 'inline-block', width: 12, height: 10, borderRadius: 2 },
}

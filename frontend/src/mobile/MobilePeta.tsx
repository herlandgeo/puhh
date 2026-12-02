import { useEffect, useRef, useState, type CSSProperties } from 'react'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { gisGet, metaGet } from './store'
import { pullMasters } from './sync'
import { escHtml } from '../utils/htmlAman'

import type { Rec } from '../types/data'
// Peta lapangan: tile OSM (online, ter-cache), overlay GeoJSON proyek (cache lokal),
// marker posisi GPS. GPS pakai navigator.geolocation (didukung Android WebView).
export default function MobilePeta({ online }: { online: boolean }) {
  const elRef   = useRef<HTMLDivElement>(null)
  const mapRef  = useRef<L.Map | null>(null)
  const gpsRef  = useRef<{ marker: L.CircleMarker; circle: L.Circle } | null>(null)
  const dataRef = useRef<L.LayerGroup | null>(null)     // layer group data proyek
  const watchRef = useRef<number | null>(null)
  const followRef = useRef(false)
  const [follow, setFollow] = useState(false)   // default bebas → peta bisa digeser
  useEffect(() => { followRef.current = follow }, [follow])
  const [labels, setLabels] = useState(true)
  useEffect(() => {
    const m = mapRef.current
    if (m) m.getContainer().classList.toggle('leaflet-hide-labels', !labels)
  }, [labels])
  const [info,   setInfo]   = useState('')
  const [busy,   setBusy]   = useState(false)

  // init map
  useEffect(() => {
    if (mapRef.current || !elRef.current) return
    // zoomControl off: cegah tumpang tindih dgn bar tombol; pinch-zoom tetap jalan.
    const map = L.map(elRef.current, { center: [-0.5, 116.9], zoom: 9, zoomControl: false })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap',
    }).addTo(map)
    mapRef.current = map
    dataRef.current = L.layerGroup().addTo(map)
    loadCache()
    startGps()
    return () => { if (watchRef.current != null) navigator.geolocation?.clearWatch(watchRef.current) }
     
  }, [])

  const loadCache = async (fit = true) => {
    const map = mapRef.current; if (!map) return
    const grup = dataRef.current; if (!grup) return
    grup.clearLayers()
    let nl = 0
    const bounds: L.LatLngTuple[] = []

    // Hanya layer GeoJSON (batas petak/blok). Titik pohon (10000) tak ditampilkan.
    const layers = await gisGet('layers')
    ;(layers?.geojson || []).forEach((lyr: Rec) => {
      try {
        const gj = typeof lyr.geojson === 'string' ? JSON.parse(lyr.geojson) : lyr.geojson
        const style = (typeof lyr.style === 'string' ? JSON.parse(lyr.style) : lyr.style) || {}
        const gl = L.geoJSON(gj, {
          style: { color: style.color || '#7c3aed', weight: style.weight || 2, fillOpacity: style.fillOpacity ?? .1 },
          onEachFeature: (feat, ly) => {
            const p = feat.properties || {}
            const lbl = _petakLabel(p)
            // Popup: semua atribut fitur → info lokasi.
            const rows = Object.entries(p)
              .filter(([k, v]) => v != null && v !== '' && !k.startsWith('_') && !/^(fid|objectid)$/i.test(k))
              .map(([k, v]) => `<div><b>${escHtml(k)}</b>: ${escHtml(v)}</div>`).join('')
            ly.bindPopup(`<div style="font-size:12px;max-width:220px">${lbl ? `<div style="font-weight:700;margin-bottom:3px">${escHtml(lbl)}</div>` : ''}${rows || 'Tanpa atribut'}</div>`)
            // Label petak (permanen) di tengah fitur.
            if (lbl && 'getBounds' in ly) ly.bindTooltip(escHtml(lbl), { permanent: true, direction: 'center', className: 'petak-lbl', opacity: 0.9 })
          },
        }).addTo(grup)
        gl.eachLayer(l => { try { if ('getBounds' in l) bounds.push(...boundsToArr((l as L.Polygon).getBounds())) } catch {} })
        nl++
      } catch { /* skip layer rusak */ }
    })

    const last = await metaGet('last_pull')
    setInfo(`${nl} layer petak${last ? ` · sinkron ${new Date(last).toLocaleString('id-ID')}` : ' · belum diunduh'}`)
    if (fit && bounds.length) { try { map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 }) } catch {} }
  }

  const startGps = () => {
    if (!navigator.geolocation) { setInfo(i => i + ' · GPS tak tersedia'); return }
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
      err => setInfo(i => i + ' · GPS: ' + err.message),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
    )
  }

  const unduh = async () => {
    if (!online) { setInfo('Tidak ada jaringan untuk mengunduh'); return }
    setBusy(true)
    try { const r = await pullMasters(); await loadCache(); setInfo(`Terunduh: ${r.points} titik, ${r.layers} layer`) }
    catch (e) { setInfo('Gagal unduh: ' + (e?.message || 'error')) }
    finally { setBusy(false) }
  }

  const keGps = () => {
    const m = mapRef.current, g = gpsRef.current
    if (m && g) { setFollow(true); m.setView(g.marker.getLatLng(), 17) }
  }

  return (
    <div style={{ position: 'relative', height: '100%' }}>
      <div ref={elRef} style={{ position: 'absolute', inset: 0 }} />
      <div style={ov.bar}>
        <button style={ov.btn} onClick={unduh} disabled={busy}>{busy ? '…' : '⬇ Unduh Peta'}</button>
        <button style={{ ...ov.btn, background: follow ? 'var(--c-blue)' : '#475569' }} onClick={() => setFollow(f => !f)}>
          {follow ? '📍 Ikuti' : '📍 Bebas'}
        </button>
        <button style={{ ...ov.btn, background: labels ? '#16294a' : '#475569' }} onClick={() => setLabels(v => !v)}>
          {labels ? '🏷️ Label' : '🏷️ Label'}
        </button>
        <button style={ov.btn} onClick={keGps}>Ke GPS</button>
      </div>
      <div style={ov.zoom}>
        <button style={ov.zoomBtn} onClick={() => mapRef.current?.zoomIn()}>+</button>
        <button style={ov.zoomBtn} onClick={() => mapRef.current?.zoomOut()}>−</button>
      </div>
      {info && <div style={ov.info}>{info}</div>}
    </div>
  )
}

function boundsToArr(b: L.LatLngBounds): L.LatLngTuple[] { return [[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]] }

const _PETAK_KEYS = ['petak', 'no_petak', 'nama_petak', 'kode_petak', 'nama', 'name', 'blok', 'label', 'id_petak']
function _petakLabel(p: Rec) {
  for (const k of Object.keys(p || {})) {
    if (_PETAK_KEYS.includes(k.toLowerCase()) && p[k] != null && p[k] !== '') return p[k]
  }
  return ''
}

// CSS label petak (sekali).
if (typeof document !== 'undefined' && !document.getElementById('petak-lbl-css')) {
  const st = document.createElement('style'); st.id = 'petak-lbl-css'
  st.textContent = '.petak-lbl{background:rgba(255,255,255,.72);border:0;box-shadow:none;color:#4c1d95;font-size:10px;font-weight:700;padding:0 3px;border-radius:3px;white-space:nowrap}.petak-lbl:before{display:none}.leaflet-hide-labels .petak-lbl{display:none}'
  document.head.appendChild(st)
}

const ov: Record<string, CSSProperties> = {
  bar:  { position: 'absolute', top: 8, left: 8, right: 8, zIndex: 500, display: 'flex', gap: 6, flexWrap: 'wrap' },
  btn:  { padding: '8px 12px', borderRadius: 8, border: 'none', background: '#16294a', color: '#fff', fontSize: 13, fontWeight: 600, boxShadow: '0 1px 4px rgba(0,0,0,.3)' },
  info: { position: 'absolute', bottom: 8, left: 8, right: 8, zIndex: 500, background: 'rgba(15,32,56,.85)', color: '#fff', padding: '6px 10px', borderRadius: 8, fontSize: 12 },
  zoom: { position: 'absolute', right: 10, bottom: 56, zIndex: 500, display: 'flex', flexDirection: 'column', gap: 6 },
  zoomBtn: { width: 46, height: 46, borderRadius: 10, border: 'none', background: '#16294a', color: '#fff', fontSize: 24, fontWeight: 700, boxShadow: '0 1px 4px rgba(0,0,0,.4)', lineHeight: 1 },
}

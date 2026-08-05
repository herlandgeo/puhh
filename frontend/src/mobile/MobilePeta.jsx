import { useEffect, useRef, useState } from 'react'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { gisGet, metaGet } from './store'
import { pullMasters } from './sync'

const STATUS_COLOR = { lhc: '#64748b', ukur: '#f59e0b', lhp: '#2563eb', dijual: '#dc2626' }

// Peta lapangan: tile OSM (online, ter-cache), overlay GeoJSON proyek (cache lokal),
// marker posisi GPS. GPS pakai navigator.geolocation (didukung Android WebView).
export default function MobilePeta({ online }) {
  const elRef   = useRef(null)
  const mapRef  = useRef(null)
  const gpsRef  = useRef(null)     // {marker, circle}
  const dataRef = useRef(null)     // layer group data proyek
  const watchRef = useRef(null)
  const [follow, setFollow] = useState(true)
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
    // eslint-disable-next-line
  }, [])

  const loadCache = async () => {
    const map = mapRef.current; if (!map) return
    dataRef.current.clearLayers()
    let n = 0, bounds = []

    const pts = await gisGet('points')
    ;(pts?.geojson?.points || []).forEach(p => {
      if (p.lat == null || p.lng == null) return
      L.circleMarker([p.lat, p.lng], {
        radius: 4, color: STATUS_COLOR[p.status_gis] || '#334155',
        fillColor: STATUS_COLOR[p.status_gis] || '#334155', fillOpacity: .85, weight: 1,
      }).bindPopup(`<b>${p.no_pohon || ''}</b><br>${p.jenis || ''}<br>${p.kode_blok || ''} · ${p.volume ?? ''} m³`)
        .addTo(dataRef.current)
      bounds.push([p.lat, p.lng]); n++
    })

    const layers = await gisGet('layers')
    ;(layers?.geojson || []).forEach(lyr => {
      try {
        const gj = typeof lyr.geojson === 'string' ? JSON.parse(lyr.geojson) : lyr.geojson
        const style = (typeof lyr.style === 'string' ? JSON.parse(lyr.style) : lyr.style) || {}
        const gl = L.geoJSON(gj, {
          style: { color: style.color || '#7c3aed', weight: style.weight || 2, fillOpacity: style.fillOpacity ?? .1 },
        }).addTo(dataRef.current)
        gl.eachLayer(l => { try { l.getBounds && bounds.push(...boundsToArr(l.getBounds())) } catch {} })
      } catch { /* skip layer rusak */ }
    })

    const last = await metaGet('last_pull')
    setInfo(`${n} titik${last ? ` · sinkron ${new Date(last).toLocaleString('id-ID')}` : ' · belum diunduh'}`)
    if (bounds.length) { try { map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 }) } catch {} }
  }

  const startGps = () => {
    if (!navigator.geolocation) { setInfo(i => i + ' · GPS tak tersedia'); return }
    watchRef.current = navigator.geolocation.watchPosition(
      pos => {
        const { latitude, longitude, accuracy } = pos.coords
        const map = mapRef.current; if (!map) return
        const ll = [latitude, longitude]
        if (!gpsRef.current) {
          const marker = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map)
          const circle = L.circle(ll, { radius: accuracy || 20, color: '#2563eb', weight: 1, fillOpacity: .1 }).addTo(map)
          gpsRef.current = { marker, circle }
        } else {
          gpsRef.current.marker.setLatLng(ll)
          gpsRef.current.circle.setLatLng(ll).setRadius(accuracy || 20)
        }
        if (follow) map.setView(ll, Math.max(map.getZoom(), 16))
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
        <button style={{ ...ov.btn, background: follow ? '#2563eb' : '#475569' }} onClick={() => setFollow(f => !f)}>
          {follow ? '📍 Ikuti' : '📍 Bebas'}
        </button>
        <button style={ov.btn} onClick={keGps}>Ke GPS</button>
      </div>
      {info && <div style={ov.info}>{info}</div>}
    </div>
  )
}

function boundsToArr(b) { return [[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]] }

const ov = {
  bar:  { position: 'absolute', top: 8, left: 8, right: 8, zIndex: 500, display: 'flex', gap: 6, flexWrap: 'wrap' },
  btn:  { padding: '8px 12px', borderRadius: 8, border: 'none', background: '#16294a', color: '#fff', fontSize: 13, fontWeight: 600, boxShadow: '0 1px 4px rgba(0,0,0,.3)' },
  info: { position: 'absolute', bottom: 8, left: 8, right: 8, zIndex: 500, background: 'rgba(15,32,56,.85)', color: '#fff', padding: '6px 10px', borderRadius: 8, fontSize: 12 },
}

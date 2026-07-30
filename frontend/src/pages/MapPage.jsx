import { useEffect, useRef, useState, useCallback } from 'react'
import { Map as MapIcon, RefreshCw, Layers, Info, Upload } from 'lucide-react'
import { Link } from 'react-router-dom'
import * as L from 'leaflet'
import api from '../utils/api'
import { fmtVol, fmtInt } from '../utils/fmt'

/* Fix leaflet default icon */
delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
})

/* ── Metrik monitoring ─────────────────────────────────────── */
const METRICS = {
  ukur: { label: 'Realisasi Pengukuran', vol: 'ukur_vol', btg: 'ukur_btg', base: '#d97706', ramp: ['#fef3c7','#fde68a','#fbbf24','#f59e0b','#b45309'] },
  lhp:  { label: 'Realisasi LHP',         vol: 'lhp_vol',  btg: 'lhp_btg',  base: '#2563eb', ramp: ['#dbeafe','#bfdbfe','#93c5fd','#3b82f6','#1d4ed8'] },
  jual: { label: 'Realisasi Penjualan',   vol: 'jual_vol', btg: 'jual_btg', base: '#16a34a', ramp: ['#dcfce7','#bbf7d0','#86efac','#22c55e','#15803d'] },
}
const norm = s => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '')

export default function MapPage() {
  const mapEl    = useRef(null)
  const mapRef   = useRef(null)
  const layerRef = useRef(null)
  const [geo, setGeo]       = useState(null)   // {geojson, petak_key, count}
  const [mon, setMon]       = useState({})     // petak agg keyed by norm
  const [metric, setMetric] = useState('ukur')
  const [tahun, setTahun]   = useState('')     // '' = semua tahun
  const [loading, setLoading] = useState(true)
  const now = new Date()
  const TAHUN_OPT = Array.from({ length: 7 }, (_, i) => now.getFullYear() - i)

  /* ── Init map + basemaps ── */
  useEffect(() => {
    if (mapRef.current) return
    const map = L.map(mapEl.current, { center: [-0.5, 116.9], zoom: 9 })
    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19, attribution: '© OpenStreetMap' })
    const topo = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: 'Esri Topographic' })
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: 'Esri Satellite' })
    topo.addTo(map)
    L.control.layers({ 'Topografi': topo, 'Satelit': sat, 'OpenStreetMap': osm }, {}, { position: 'topright' }).addTo(map)
    mapRef.current = map
    setTimeout(() => map.invalidateSize(), 200)
  }, [])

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

  /* ── Render choropleth ── */
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (layerRef.current) { map.removeLayer(layerRef.current); layerRef.current = null }
    if (!geo?.geojson) return

    const M = METRICS[metric]
    const key = geo.petak_key
    const valOf = (feat) => {
      const rec = mon[norm(feat.properties?.[key])]
      return rec ? (rec[M.vol] || 0) : 0
    }
    const maxV = Math.max(1, ...geo.geojson.features.map(valOf))
    const color = (v) => {
      if (v <= 0) return '#e5e7eb'
      const t = v / maxV
      const i = t > 0.8 ? 4 : t > 0.6 ? 3 : t > 0.4 ? 2 : t > 0.2 ? 1 : 0
      return M.ramp[i]
    }

    const layer = L.geoJSON(geo.geojson, {
      style: (feat) => ({ color: '#334155', weight: 1, fillColor: color(valOf(feat)), fillOpacity: 0.7 }),
      onEachFeature: (feat, lyr) => {
        const rec = mon[norm(feat.properties?.[key])] || {}
        const nama = feat.properties?.[key] ?? '-'
        lyr.bindTooltip(String(nama), { sticky: true })
        lyr.bindPopup(`
          <div style="font-family:sans-serif;min-width:190px">
            <div style="font-weight:700;font-size:13px;margin-bottom:2px">Petak ${nama}</div>
            <div style="font-size:11px;color:#64748b;margin-bottom:6px">${rec.kode_blok || ''}</div>
            <table style="font-size:12px;border-collapse:collapse;width:100%">
              <tr><td style="color:#d97706">● Pengukuran</td><td style="text-align:right"><b>${fmtVol(rec.ukur_vol||0)}</b> m³ / ${fmtInt(rec.ukur_btg||0)} btg</td></tr>
              <tr><td style="color:#2563eb">● LHP</td><td style="text-align:right"><b>${fmtVol(rec.lhp_vol||0)}</b> m³ / ${fmtInt(rec.lhp_btg||0)} btg</td></tr>
              <tr><td style="color:#16a34a">● Penjualan</td><td style="text-align:right"><b>${fmtVol(rec.jual_vol||0)}</b> m³ / ${fmtInt(rec.jual_btg||0)} btg</td></tr>
            </table>
          </div>`)
        lyr.on({
          mouseover: e => e.target.setStyle({ weight: 3, color: '#0f172a' }),
          mouseout:  e => layer.resetStyle(e.target),
        })
      },
    }).addTo(map)
    layerRef.current = layer
    try { map.fitBounds(layer.getBounds(), { padding: [20, 20] }) } catch {}
  }, [geo, mon, metric])

  const M = METRICS[metric]
  const hasGeo = geo?.geojson && geo.count > 0

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <MapIcon size={18} style={{ color: 'var(--c-accent)' }} />
        <h1 className="font-display font-bold text-lg" style={{ color: 'var(--c-text)' }}>WebGIS — Monitoring per Petak</h1>
        <div className="flex-1" />
        <select className="input input-sm" style={{ width: 140 }} value={tahun} onChange={e => setTahun(e.target.value)}>
          <option value="">Semua Tahun</option>
          {TAHUN_OPT.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat
        </button>
      </div>

      {/* Metric switcher */}
      <div className="flex gap-2 flex-wrap">
        {Object.entries(METRICS).map(([k, m]) => (
          <button key={k} onClick={() => setMetric(k)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
            style={{
              background: metric === k ? m.base : 'var(--c-surface2)',
              color: metric === k ? '#fff' : 'var(--c-text2)',
              border: `1px solid ${metric === k ? m.base : 'var(--c-border)'}`,
            }}>
            {m.label}
          </button>
        ))}
      </div>

      <div className="card overflow-hidden relative" style={{ height: '68vh' }}>
        <div ref={mapEl} style={{ position: 'absolute', inset: 0 }} />

        {/* Legend */}
        {hasGeo && (
          <div className="absolute z-[500] bottom-4 left-4 rounded-lg px-3 py-2 text-xs"
            style={{ background: 'rgba(255,255,255,.94)', boxShadow: '0 2px 10px rgba(0,0,0,.15)', color: '#0f172a' }}>
            <div className="font-bold mb-1">{M.label} (m³)</div>
            <div className="flex items-center gap-1">
              <span style={{ color: '#64748b' }}>rendah</span>
              {M.ramp.map((c, i) => <span key={i} style={{ width: 20, height: 12, background: c, display: 'inline-block' }} />)}
              <span style={{ color: '#64748b' }}>tinggi</span>
            </div>
            <div className="flex items-center gap-1 mt-1" style={{ color: '#64748b' }}>
              <span style={{ width: 20, height: 12, background: '#e5e7eb', display: 'inline-block' }} /> tidak ada data
            </div>
          </div>
        )}

        {/* No geojson state */}
        {!loading && !hasGeo && (
          <div className="absolute inset-0 z-[500] flex items-center justify-center" style={{ background: 'rgba(248,250,252,.85)' }}>
            <div className="text-center card p-6 max-w-sm">
              <Upload size={34} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
              <div className="font-bold text-sm mb-1" style={{ color: 'var(--c-text)' }}>Batas petak belum diupload</div>
              <p className="text-xs mb-3" style={{ color: 'var(--c-text2)' }}>
                Upload file <b>GeoJSON</b> batas petak di Master Data untuk menampilkan peta monitoring.
              </p>
              <Link to="/master" className="btn btn-primary btn-sm"><Layers size={13} /> Buka Master Data</Link>
            </div>
          </div>
        )}
      </div>

      <p className="text-xs flex items-center gap-1.5" style={{ color: 'var(--c-text3)' }}>
        <Info size={13} /> Warna petak = intensitas {M.label.toLowerCase()}. Klik petak untuk rincian Pengukuran / LHP / Penjualan.
        Basemap: Topografi · Satelit · OSM (pojok kanan atas).
      </p>
    </div>
  )
}

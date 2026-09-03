import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { Map as MapIcon, RefreshCw, Layers, Info, Upload, Search, Tag, X, LineChart as LineIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import * as L from 'leaflet'
import { LineChart, Line, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import api from '../utils/api'
import { fmtVol, fmtInt } from '../utils/fmt'
import { tahunOptions } from '../utils/tahun'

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
  const [q, setQ]           = useState('')     // search petak
  const [blok, setBlok]     = useState('')     // filter blok
  const [showLabels, setShowLabels] = useState(true)
  const [showChart, setShowChart]   = useState(true)
  const now = new Date()
  const TAHUN_OPT = tahunOptions()

  // Blok dari geojson (_blok) + fallback data monitoring.
  const blokList = useMemo(() => {
    const s = new Set()
    if (geo?.geojson) geo.geojson.features.forEach(f => { const b = f.properties?._blok; if (b != null && b !== '') s.add(String(b)) })
    Object.values(mon).forEach(r => { if (r.kode_blok && r.kode_blok !== '-') s.add(r.kode_blok) })
    return [...s].sort()
  }, [geo, mon])

  // Fitur yang ditampilkan (filter blok + search). Blok dari geojson bila ada.
  const shownFeatures = useMemo(() => {
    if (!geo?.geojson) return []
    const key = geo.petak_key
    const kw = q.trim().toLowerCase()
    return geo.geojson.features.filter(f => {
      const nm = String(f.properties?.[key] ?? '')
      const rec = mon[norm(nm)]
      const fblok = f.properties?._blok != null && f.properties._blok !== '' ? String(f.properties._blok) : (rec?.kode_blok || '')
      if (blok && fblok !== blok) return false
      if (kw && !nm.toLowerCase().includes(kw)) return false
      return true
    })
  }, [geo, mon, blok, q])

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

    if (!shownFeatures.length) return
    const M = METRICS[metric]
    const key = geo.petak_key
    const valOf = (feat) => {
      const rec = mon[norm(feat.properties?.[key])]
      return rec ? (rec[M.vol] || 0) : 0
    }
    const maxV = Math.max(1, ...shownFeatures.map(valOf))
    const color = (v) => {
      if (v <= 0) return '#e5e7eb'
      const t = v / maxV
      const i = t > 0.8 ? 4 : t > 0.6 ? 3 : t > 0.4 ? 2 : t > 0.2 ? 1 : 0
      return M.ramp[i]
    }

    const layer = L.geoJSON({ type: 'FeatureCollection', features: shownFeatures }, {
      style: (feat) => ({ color: '#334155', weight: 1, fillColor: color(valOf(feat)), fillOpacity: 0.7 }),
      onEachFeature: (feat, lyr) => {
        const rec = mon[norm(feat.properties?.[key])] || {}
        const nama = feat.properties?.[key] ?? '-'
        const luas = geo.luas_key ? feat.properties?.[geo.luas_key] : null
        if (showLabels)
          lyr.bindTooltip(String(nama), { permanent: true, direction: 'center', className: 'petak-label' })
        else
          lyr.bindTooltip(String(nama), { sticky: true })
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
          mouseover: e => e.target.setStyle({ weight: 3, color: '#0f172a' }),
          mouseout:  e => layer.resetStyle(e.target),
        })
      },
    }).addTo(map)
    layerRef.current = layer
    try { map.fitBounds(layer.getBounds(), { padding: [20, 20] }) } catch {}
  }, [shownFeatures, mon, metric, showLabels])

  const M = METRICS[metric]
  const hasGeo = geo?.geojson && geo.count > 0

  // Data chart: top petak by metrik (dari fitur yang ditampilkan).
  const chartData = useMemo(() => {
    if (!geo?.geojson) return []
    const key = geo.petak_key
    return shownFeatures.map(f => {
      const nm = String(f.properties?.[key] ?? '-')
      const rec = mon[norm(nm)] || {}
      return { petak: nm, vol: rec[M.vol] || 0 }
    }).filter(d => d.vol > 0).sort((a, b) => b.vol - a.vol).slice(0, 12)
  }, [shownFeatures, mon, metric, geo])

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <MapIcon size={18} style={{ color: 'var(--c-accent)' }} />
        <h1 className="font-display font-bold text-lg" style={{ color: 'var(--c-text)' }}>Monitoring Spasial — per Petak</h1>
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

      {/* Filter: search + blok + label */}
      {hasGeo && (
        <div className="flex gap-2 flex-wrap items-center">
          <div className="relative">
            <Search size={14} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--c-text3)' }} />
            <input className="input" style={{ paddingLeft: 30, width: 200 }} placeholder="Cari petak…"
              value={q} onChange={e => setQ(e.target.value)} />
            {q && <button onClick={() => setQ('')} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--c-text3)' }}><X size={14} /></button>}
          </div>
          <select className="input" style={{ width: 200 }} value={blok} onChange={e => setBlok(e.target.value)}>
            <option value="">Semua Blok</option>
            {blokList.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--c-text2)' }}>
            <input type="checkbox" checked={showLabels} onChange={e => setShowLabels(e.target.checked)} />
            <Tag size={13} /> Label petak
          </label>
          <span className="text-xs" style={{ color: 'var(--c-text3)' }}>{shownFeatures.length} petak tampil</span>
        </div>
      )}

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

        {/* Chart overlay (line) — di dalam view */}
        {hasGeo && (
          <div className="absolute z-[500] bottom-4 right-4" style={{ width: showChart ? 360 : 'auto' }}>
            {showChart ? (
              <div className="rounded-lg" style={{ background: 'rgba(255,255,255,.95)', boxShadow: '0 2px 12px rgba(0,0,0,.18)' }}>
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
            ) : (
              <button onClick={() => setShowChart(true)}
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                style={{ background: 'rgba(255,255,255,.95)', boxShadow: '0 2px 12px rgba(0,0,0,.18)', color: '#0f172a' }}>
                <LineIcon size={14} /> Chart
              </button>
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

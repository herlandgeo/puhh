import { useEffect, useRef, useState, useCallback } from 'react'
import {
  Map, Layers, Upload, RefreshCw, X, FileSpreadsheet,
  Eye, EyeOff, AlertCircle, CheckCircle2, Trash2, Palette
} from 'lucide-react'
import * as L from 'leaflet'
import toast from 'react-hot-toast'
import * as XLSX from 'xlsx-js-style'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'

/* ── Fix leaflet default icon ───────────────────────────── */
delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
})

/* ── Status config ──────────────────────────────────────── */
const STATUS_CFG = {
  lhc:    { label: 'LHC (Inventarisasi)',  color: '#94a3b8', fill: '#e2e8f0', r: 4 },
  ukur:   { label: 'Sudah Diukur',         color: '#f59e0b', fill: '#fef3c7', r: 5 },
  lhp:    { label: 'Sudah LHP',            color: '#3b82f6', fill: '#dbeafe', r: 5 },
  dijual: { label: 'Sudah Dijual',         color: '#22c55e', fill: '#dcfce7', r: 6 },
}

/* ── Default layer style ────────────────────────────────── */
const DEFAULT_STYLE = { color: '#8b5cf6', fillColor: '#8b5cf6', weight: 2, fillOpacity: 0.12, pointRadius: 5 }

/* ── Create GeoJSON Leaflet layer ───────────────────────── */
function createGeoJSONLayer(geojson, style, map) {
  const s = { ...DEFAULT_STYLE, ...style }
  return L.geoJSON(geojson, {
    style: { color: s.color, fillColor: s.fillColor || s.color, weight: s.weight, fillOpacity: s.fillOpacity },
    pointToLayer: (f, latlng) => L.circleMarker(latlng, {
      radius: s.pointRadius || 5, color: s.color, fillColor: s.fillColor || s.color,
      fillOpacity: 0.85, weight: s.weight,
    }),
    onEachFeature: (f, lyr) => {
      if (f.properties && Object.keys(f.properties).length) {
        const rows = Object.entries(f.properties).slice(0, 8)
          .map(([k, v]) => `<tr><td style="color:#64748b;padding-right:8px">${k}</td><td><b>${v ?? '—'}</b></td></tr>`).join('')
        lyr.bindPopup(`<table style="font-size:11px">${rows}</table>`)
      }
    },
  }).addTo(map)
}

/* ── Symbology panel ────────────────────────────────────── */
function SymbologyPanel({ style, onChange }) {
  const s = { ...DEFAULT_STYLE, ...style }
  return (
    <div className="mt-1.5 px-2 py-2.5 rounded-lg space-y-2"
      style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
      <div className="flex items-center gap-2">
        <span className="text-xs flex-shrink-0" style={{ color:'var(--c-text2)', width:54 }}>Warna</span>
        <input type="color" value={s.color}
          onChange={e => onChange({ ...s, color: e.target.value, fillColor: e.target.value })}
          className="w-8 h-6 rounded cursor-pointer p-0 border-0 flex-shrink-0"
          style={{ WebkitAppearance:'none', background:'none' }}/>
        <span className="text-xs font-mono" style={{ color:'var(--c-text3)' }}>{s.color}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs flex-shrink-0" style={{ color:'var(--c-text2)', width:54 }}>Garis</span>
        <input type="range" min={0.5} max={8} step={0.5} value={s.weight}
          onChange={e => onChange({ ...s, weight: parseFloat(e.target.value) })}
          className="flex-1" style={{ accentColor: s.color }}/>
        <span className="text-xs w-5 text-right" style={{ color:'var(--c-text3)' }}>{s.weight}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs flex-shrink-0" style={{ color:'var(--c-text2)', width:54 }}>Isi</span>
        <input type="range" min={0} max={1} step={0.05} value={s.fillOpacity}
          onChange={e => onChange({ ...s, fillOpacity: parseFloat(e.target.value) })}
          className="flex-1" style={{ accentColor: s.color }}/>
        <span className="text-xs w-7 text-right" style={{ color:'var(--c-text3)' }}>
          {Math.round(s.fillOpacity * 100)}%
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs flex-shrink-0" style={{ color:'var(--c-text2)', width:54 }}>Radius</span>
        <input type="range" min={3} max={15} step={1} value={s.pointRadius || 5}
          onChange={e => onChange({ ...s, pointRadius: parseInt(e.target.value) })}
          className="flex-1" style={{ accentColor: s.color }}/>
        <span className="text-xs w-5 text-right" style={{ color:'var(--c-text3)' }}>{s.pointRadius || 5}</span>
      </div>
    </div>
  )
}

/* ── UTM → WGS84 ────────────────────────────────────────── */
function utmToWgs84(easting, northing, zone, isNorth) {
  const k0 = 0.9996, a = 6378137, f = 1/298.257223563
  const b = a*(1-f), e2 = (a*a-b*b)/(a*a)
  const e1 = (1-Math.sqrt(1-e2))/(1+Math.sqrt(1-e2))
  const x = easting - 500000
  const y = isNorth ? northing : northing - 10000000
  const M = y/k0
  const mu = M/(a*(1-e2/4-3*e2*e2/64-5*e2*e2*e2/256))
  const p1 = (3*e1/2-27*e1**3/32)*Math.sin(2*mu)
  const p2 = (21*e1*e1/16-55*e1**4/32)*Math.sin(4*mu)
  const p3 = (151*e1**3/96)*Math.sin(6*mu)
  const fp  = mu+p1+p2+p3
  const sinFp = Math.sin(fp), cosFp = Math.cos(fp), tanFp = Math.tan(fp)
  const N1 = a/Math.sqrt(1-e2*sinFp*sinFp)
  const T1 = tanFp*tanFp
  const C1 = e2/(1-e2)*cosFp*cosFp
  const R1 = a*(1-e2)/Math.pow(1-e2*sinFp*sinFp, 1.5)
  const D  = x/(N1*k0)
  const lat = fp - (N1*tanFp/R1)*(
    D*D/2 - (5+3*T1+10*C1-4*C1*C1-9*e2)*D**4/24
    + (61+90*T1+298*C1+45*T1*T1-252*e2-3*C1*C1)*D**6/720
  )
  const lng0 = (zone-1)*6-180+3
  const lngRad = (D - (1+2*T1+C1)*D**3/6
    + (5-2*C1+28*T1-3*C1*C1+8*e2+24*T1*T1)*D**5/120
  )/cosFp + lng0*Math.PI/180
  return { lat: lat*180/Math.PI, lng: lngRad*180/Math.PI }
}

/* ── DMS → Decimal Degrees ──────────────────────────────── */
function dmsToDD(str) {
  const s = String(str).trim()
  const m = s.match(/(-?\d+)[°\s]+(\d+)['\s]+([0-9.]+)["\s]*([NSEW]?)/i)
  if (m) {
    let dd = Math.abs(parseFloat(m[1])) + parseFloat(m[2])/60 + parseFloat(m[3])/3600
    if (/[SW]/i.test(m[4]) || parseFloat(m[1]) < 0) dd = -dd
    return dd
  }
  const n = parseFloat(s)
  return isNaN(n) ? null : n
}

function parseCoord(val) {
  if (val == null || val === '') return null
  const s = String(val).trim()
  if (/[°'"NSEWnsew]/.test(s)) return dmsToDD(s)
  const n = parseFloat(s.replace(',', '.'))
  return isNaN(n) ? null : n
}

function isUTM(lat, lng) {
  return Math.abs(lat) > 90 || Math.abs(lng) > 180
}

/* ── Auto-detect column by keywords ────────────────────── */
function detectCol(headers, patterns) {
  const lc = headers.map(h => String(h).toLowerCase())
  const idx = lc.findIndex(h => patterns.some(p => p.test(h)))
  return idx >= 0 ? headers[idx] : ''
}

/* ═══════════════════════════════════════════════════════ */
/*  MODAL: Import Koordinat dari Excel                     */
/* ═══════════════════════════════════════════════════════ */
function ImportKoordModal({ onClose, onSuccess }) {
  const [file,     setFile]     = useState(null)
  const [headers,  setHeaders]  = useState([])
  const [rawData,  setRawData]  = useState([])
  const [preview,  setPreview]  = useState([])
  const [cols,     setCols]     = useState({ id:'', lat:'', lng:'' })
  const [format,   setFormat]   = useState('auto')
  const [utmZone,  setUtmZone]  = useState('50')
  const [utmHemi,  setUtmHemi]  = useState('S')
  const [loading,  setLoading]  = useState(false)
  const [result,   setResult]   = useState(null)

  const onFileChange = (f) => {
    if (!f) return
    setFile(f); setResult(null)
    const reader = new FileReader()
    reader.onload = e => {
      try {
        const wb  = XLSX.read(new Uint8Array(e.target.result), { type: 'array' })
        const ws  = wb.Sheets[wb.SheetNames[0]]
        const arr = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
        if (!arr.length) { toast.error('File kosong'); return }
        const hdr = arr[0].map(h => String(h).trim())
        setHeaders(hdr)
        setRawData(arr.slice(1).filter(r => r.some(c => c !== '')))
        setPreview(arr.slice(1, 6))
        setCols({
          id:  detectCol(hdr, [/^(no[_\s]?pohon|id[_\s]?barcode|barcode|id_kayu|no_batang)$/i, /pohon|barcode/i]),
          lat: detectCol(hdr, [/^(lat|latitude|lintang|y|northing|koordinat_y)$/i, /lintang|northing/i]),
          lng: detectCol(hdr, [/^(lon|long|longitude|bujur|x|easting|koordinat_x)$/i, /bujur|easting/i]),
        })
      } catch (err) { toast.error('Gagal membaca file: ' + err.message) }
    }
    reader.readAsArrayBuffer(f)
  }

  const doImport = async () => {
    const idI  = headers.indexOf(cols.id)
    const latI = headers.indexOf(cols.lat)
    const lngI = headers.indexOf(cols.lng)
    if (idI < 0)  return toast.error('Pilih kolom ID / No Pohon')
    if (latI < 0) return toast.error('Pilih kolom Latitude / Y / Northing')
    if (lngI < 0) return toast.error('Pilih kolom Longitude / X / Easting')

    setLoading(true)
    const points = []
    const parseErrors = []
    rawData.forEach((row, ri) => {
      const id  = String(row[idI] ?? '').trim()
      if (!id) return
      let lat = parseCoord(row[latI])
      let lng = parseCoord(row[lngI])
      if (lat == null || lng == null) {
        parseErrors.push({ id, row: ri+2, issue: 'koordinat tidak terbaca' })
        return
      }
      const needUTM = format === 'utm' || (format === 'auto' && isUTM(lat, lng))
      if (needUTM) {
        const zone = parseInt(utmZone) || 50
        const conv = utmToWgs84(lng, lat, zone, utmHemi === 'N')
        lat = conv.lat; lng = conv.lng
      }
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        parseErrors.push({ id, row: ri+2, issue: `koordinat di luar batas (${lat.toFixed(4)}, ${lng.toFixed(4)})` })
        return
      }
      points.push({ id_barcode: id, lat, lng })
    })

    if (!points.length) {
      setLoading(false)
      setResult({ ok: false, msg: `Tidak ada baris valid. ${parseErrors.length} baris gagal parse.`, parseErrors })
      return
    }

    try {
      const { data } = await api.post('/gis/save-koordinat', { points })
      setResult({
        ok: true,
        updated: data.updated,
        skipped: data.skipped,
        errors: data.errors,
        parseErrors,
        detail: data.error_detail,
      })
      if (data.updated > 0) { toast.success(`${data.updated} titik tersimpan`); onSuccess() }
      else toast.error('Tidak ada data cocok. Pastikan ID Barcode/No Pohon sesuai data LHC.')
    } catch (err) {
      setResult({ ok: false, msg: err.response?.data?.error || err.message })
      toast.error('Gagal menyimpan koordinat')
    } finally { setLoading(false) }
  }

  const showUTM = format === 'utm' || format === 'auto'

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose}/>
      <div className="relative w-full max-w-2xl card flex flex-col" style={{ maxHeight:'90vh', overflow:'hidden' }}>
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom:'1px solid var(--c-border)' }}>
          <div className="flex items-center gap-2 font-bold text-sm">
            <FileSpreadsheet size={16} style={{ color:'var(--c-accent)' }}/>
            Import Koordinat dari Excel
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-[var(--c-surface2)]"><X size={15}/></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Format & UTM */}
          <div className="flex flex-wrap gap-3 items-end">
            <div>
              <div className="text-xs font-semibold mb-1" style={{ color:'var(--c-text2)' }}>Format Koordinat</div>
              <select className="input w-auto" value={format} onChange={e => setFormat(e.target.value)}>
                <option value="auto">Auto-detect (DD / UTM)</option>
                <option value="dd">Decimal Degrees (DD)</option>
                <option value="dms">DMS °′″</option>
                <option value="utm">UTM</option>
              </select>
            </div>
            {showUTM && <>
              <div>
                <div className="text-xs font-semibold mb-1" style={{ color:'var(--c-text2)' }}>Zona UTM</div>
                <input className="input w-20" value={utmZone} type="number"
                  onChange={e => setUtmZone(e.target.value)} placeholder="50"/>
              </div>
              <div>
                <div className="text-xs font-semibold mb-1" style={{ color:'var(--c-text2)' }}>Hemisfer</div>
                <select className="input w-auto" value={utmHemi} onChange={e => setUtmHemi(e.target.value)}>
                  <option value="S">S – Selatan</option>
                  <option value="N">N – Utara</option>
                </select>
              </div>
            </>}
          </div>

          {/* File upload */}
          <label className="flex flex-col items-center gap-2 p-5 rounded-xl cursor-pointer transition-colors"
            style={{ border:'2px dashed var(--c-border)', background:'var(--c-surface2)' }}>
            <input type="file" className="hidden" accept=".xlsx,.xls,.csv"
              onChange={e => onFileChange(e.target.files[0])}/>
            <Upload size={26} style={{ color:'var(--c-text3)' }}/>
            <div className="text-sm font-semibold" style={{ color:'var(--c-text)' }}>
              {file ? file.name : 'Klik untuk pilih file Excel / CSV'}
            </div>
            <div className="text-xs" style={{ color:'var(--c-text3)' }}>
              Kolom: ID Barcode/No Pohon · Latitude/Northing/Y · Longitude/Easting/X
            </div>
          </label>

          {/* Mapping kolom */}
          {headers.length > 0 && (
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
                Mapping Kolom ({rawData.length} baris)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { key:'id',  label:'ID / No Pohon', icon:'🆔' },
                  { key:'lat', label:'Latitude / Y / Northing', icon:'📍' },
                  { key:'lng', label:'Longitude / X / Easting', icon:'📍' },
                ].map(({ key, label, icon }) => (
                  <div key={key}>
                    <div className="text-xs mb-1" style={{ color:'var(--c-text2)' }}>{icon} {label}</div>
                    <select className="input w-full" value={cols[key]}
                      onChange={e => setCols(c => ({ ...c, [key]: e.target.value }))}>
                      <option value="">— Pilih kolom —</option>
                      {headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                ))}
              </div>

              {/* Preview */}
              {preview.length > 0 && (
                <div className="overflow-x-auto rounded-xl border" style={{ borderColor:'var(--c-border)' }}>
                  <table className="tbl text-xs">
                    <thead><tr>{headers.map(h => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>
                      {preview.map((row, i) => (
                        <tr key={i}>{row.map((c, j) => <td key={j} className="font-mono">{String(c)}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Result */}
          {result && (
            <div className="rounded-xl p-4 space-y-2"
              style={{ background: result.ok ? 'var(--c-success-bg,#f0fdf4)' : 'var(--c-danger-bg,#fef2f2)',
                border: `1px solid ${result.ok ? '#86efac' : '#fca5a5'}` }}>
              <div className="flex items-center gap-2">
                {result.ok
                  ? <CheckCircle2 size={18} style={{ color:'var(--c-success,#16a34a)' }}/>
                  : <AlertCircle  size={18} style={{ color:'var(--c-danger,#dc2626)' }}/>}
                <span className="font-bold text-sm">
                  {result.ok
                    ? `${result.updated} titik diperbarui · ${result.skipped} tidak cocok · ${result.errors} error`
                    : result.msg}
                </span>
              </div>
              {result.parseErrors?.length > 0 && (
                <div className="text-xs" style={{ color:'var(--c-text2)' }}>
                  {result.parseErrors.length} baris gagal parse koordinat
                </div>
              )}
              {result.detail?.length > 0 && (
                <div className="space-y-1 max-h-32 overflow-y-auto text-xs">
                  {result.detail.map((e,i) => (
                    <div key={i} className="px-2 py-1 rounded" style={{ background:'rgba(239,68,68,0.08)', color:'#dc2626' }}>
                      <b>{e.id}:</b> {e.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 px-5 py-4" style={{ borderTop:'1px solid var(--c-border)' }}>
          <button className="btn btn-secondary" onClick={onClose}>Tutup</button>
          <button className="btn btn-primary" onClick={doImport}
            disabled={loading || !file || headers.length === 0}>
            {loading
              ? <><RefreshCw size={14} className="animate-spin"/> Menyimpan…</>
              : <><Upload size={14}/> Simpan Koordinat</>}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════ */
/*  MODAL: Upload SHP                                      */
/* ═══════════════════════════════════════════════════════ */
function ImportSHPModal({ onClose, onLayerAdd }) {
  const [file,      setFile]      = useState(null)
  const [layerName, setLayerName] = useState('')
  const [loading,   setLoading]   = useState(false)

  const doUpload = async () => {
    if (!file) return toast.error('Pilih file .shp terlebih dahulu')
    const name = (layerName || file.name.replace(/\.shp$/i, '')).trim() || 'Layer SHP'
    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('name', name)
      const { data } = await api.post('/gis/parse-shp', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      if (!data.ok) { toast.error(data.error || 'Gagal parsing SHP'); return }
      onLayerAdd({ id: data.id, name, geojson: data.geojson })
      toast.success(`Layer "${name}" berhasil dimuat (${data.count} fitur)`)
      onClose()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal upload SHP')
    } finally { setLoading(false) }
  }

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose}/>
      <div className="relative w-full max-w-md card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="font-bold text-sm flex items-center gap-2">
            <Layers size={16} style={{ color:'var(--c-accent)' }}/> Upload Shapefile (.shp)
          </div>
          <button onClick={onClose}><X size={15}/></button>
        </div>

        <div>
          <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>Nama Layer</div>
          <input className="input w-full" value={layerName}
            onChange={e => setLayerName(e.target.value)} placeholder="Nama layer di peta…"/>
        </div>

        <label className="flex flex-col items-center gap-2 p-5 rounded-xl cursor-pointer"
          style={{ border:'2px dashed var(--c-border)', background:'var(--c-surface2)' }}>
          <input type="file" className="hidden" accept=".shp"
            onChange={e => setFile(e.target.files[0])}/>
          <Upload size={26} style={{ color:'var(--c-text3)' }}/>
          <div className="text-sm font-semibold" style={{ color:'var(--c-text)' }}>
            {file ? file.name : 'Klik untuk pilih file .SHP'}
          </div>
          <div className="text-xs" style={{ color:'var(--c-text3)' }}>
            Hanya file geometri (.shp). Atribut dari .dbf otomatis dicari jika ada.
          </div>
        </label>

        <div className="flex justify-end gap-3">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={doUpload} disabled={loading || !file}>
            {loading ? <><RefreshCw size={14} className="animate-spin"/> Memproses…</> : <><Layers size={14}/> Muat Layer</>}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════ */
/*  MAIN MAP PAGE                                          */
/* ═══════════════════════════════════════════════════════ */
export default function MapPage() {
  const { hasRole } = useAuth()
  const mapRef      = useRef(null)
  const mapInstance = useRef(null)
  const layerGroups = useRef({})
  const customLayers = useRef([])

  const [points,       setPoints]       = useState([])
  const [blokList,     setBlokList]     = useState([])
  const [summary,      setSummary]      = useState(null)
  const [loading,      setLoading]      = useState(false)
  const [blokFilter,   setBlokFilter]   = useState('')
  const [visible,      setVisible]      = useState({ lhc:true, ukur:true, lhp:true, dijual:true })
  const [showImportXLS, setShowImportXLS] = useState(false)
  const [showImportSHP, setShowImportSHP] = useState(false)
  const [customLayerNames, setCustomLayerNames] = useState([])
  const [visibleCustom,    setVisibleCustom]    = useState({})
  const [layerStyles,      setLayerStyles]      = useState({})
  const [symboLayer,       setSymboLayer]       = useState(null)

  /* ── Init Leaflet map ─────────────────────────────────── */
  useEffect(() => {
    if (mapInstance.current || !mapRef.current) return

    const map = L.map(mapRef.current, { center: [0.5, 117.0], zoom: 10 })

    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors', maxZoom: 19,
    }).addTo(map)

    const sat = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { attribution: '© Esri World Imagery', maxZoom: 19 }
    )

    L.control.layers({ 'OpenStreetMap': osm, 'Satelit (Esri)': sat }, {}, { position: 'topright' }).addTo(map)
    L.control.scale({ imperial: false }).addTo(map)

    Object.keys(STATUS_CFG).forEach(s => {
      layerGroups.current[s] = L.layerGroup().addTo(map)
    })

    mapInstance.current = map

    // Restore SHP layers from backend DB
    api.get('/gis/layers').then(({ data }) => {
      const layers = data.layers || []
      if (!layers.length) return
      const names = [], styles = {}, vis = {}
      layers.forEach(({ id, name, geojson, style }) => {
        const s = { ...DEFAULT_STYLE, ...(style || {}) }
        const layer = createGeoJSONLayer(geojson, s, map)
        customLayers.current.push({ id, name, layer, geojson, style: s })
        names.push(name); styles[name] = s; vis[name] = true
      })
      setCustomLayerNames(names)
      setLayerStyles(styles)
      setVisibleCustom(vis)
    }).catch(() => {})

    return () => {
      if (mapInstance.current) { mapInstance.current.remove(); mapInstance.current = null }
    }
  }, [])

  /* ── Load data dari API ───────────────────────────────── */
  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const params = blokFilter ? { blok: blokFilter } : {}
      const { data } = await api.get('/gis/points', { params })
      setPoints(data.points || [])
      setBlokList(data.blok_list || [])
      setSummary(data.summary || null)
    } catch { toast.error('Gagal memuat data koordinat') }
    finally { setLoading(false) }
  }, [blokFilter])

  useEffect(() => { loadData() }, [loadData])

  /* ── Render markers ──────────────────────────────────── */
  useEffect(() => {
    if (!mapInstance.current) return
    Object.values(layerGroups.current).forEach(lg => lg.clearLayers())

    const bounds = []
    points.forEach(p => {
      const lat = parseFloat(p.lat), lng = parseFloat(p.lng)
      if (isNaN(lat) || isNaN(lng)) return
      const status = p.status_gis || 'lhc'
      if (!visible[status]) return
      const cfg = STATUS_CFG[status] || STATUS_CFG.lhc
      const mk = L.circleMarker([lat, lng], {
        radius: cfg.r, fillColor: cfg.fill, color: cfg.color,
        weight: 1.5, fillOpacity: 0.9,
      })
      mk.bindPopup(`
        <div style="font-size:12px;min-width:170px;line-height:1.6">
          <div style="font-weight:700;margin-bottom:2px">${p.no_pohon || ('ID: ' + p.id)}</div>
          <div>Jenis: <b>${p.jenis || '—'}</b> <span style="color:#64748b">(${p.kelompok_jenis || '—'})</span></div>
          <div>Blok: ${p.nama_blok || p.kode_blok || '—'}</div>
          <div>Volume: ${p.volume != null ? Number(p.volume).toFixed(3) + ' m³' : '—'}</div>
          <div>Koordinat: ${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
          <div style="margin-top:4px;display:inline-block;padding:1px 7px;border-radius:99px;
            background:${cfg.fill};color:${cfg.color};border:1px solid ${cfg.color};font-size:10px;font-weight:700">
            ${cfg.label}
          </div>
        </div>
      `)
      layerGroups.current[status]?.addLayer(mk)
      bounds.push([lat, lng])
    })

    if (bounds.length > 0) {
      try { mapInstance.current.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 15 }) }
      catch {}
    }
  }, [points, visible])

  /* ── Tambah layer SHP (id sudah disimpan di backend) ─── */
  const addShpLayer = useCallback(({ id, name, geojson }) => {
    if (!mapInstance.current) return
    const style = { ...DEFAULT_STYLE }
    const layer = createGeoJSONLayer(geojson, style, mapInstance.current)
    customLayers.current.push({ id, name, layer, geojson, style })
    setCustomLayerNames(prev => [...prev, name])
    setVisibleCustom(prev => ({ ...prev, [name]: true }))
    setLayerStyles(prev => ({ ...prev, [name]: style }))
  }, [])

  const toggleCustom = (name) => {
    const found = customLayers.current.find(l => l.name === name)
    if (!found || !mapInstance.current) return
    const newVis = !visibleCustom[name]
    setVisibleCustom(p => ({ ...p, [name]: newVis }))
    if (newVis) mapInstance.current.addLayer(found.layer)
    else mapInstance.current.removeLayer(found.layer)
  }

  const removeShpLayer = useCallback((name) => {
    const found = customLayers.current.find(l => l.name === name)
    if (found) {
      if (mapInstance.current) mapInstance.current.removeLayer(found.layer)
      if (found.id) api.delete(`/gis/layers/${found.id}`).catch(() => {})
    }
    customLayers.current = customLayers.current.filter(l => l.name !== name)
    setCustomLayerNames(prev => prev.filter(n => n !== name))
    setVisibleCustom(prev => { const n = { ...prev }; delete n[name]; return n })
    setLayerStyles(prev => { const n = { ...prev }; delete n[name]; return n })
    setSymboLayer(prev => prev === name ? null : prev)
    toast.success(`Layer "${name}" dihapus`)
  }, [])

  const updateLayerStyle = useCallback((name, style) => {
    const found = customLayers.current.find(l => l.name === name)
    if (found) {
      found.style = style
      found.layer.setStyle({
        color: style.color, fillColor: style.fillColor || style.color,
        weight: style.weight, fillOpacity: style.fillOpacity,
      })
      found.layer.eachLayer(lyr => {
        if (lyr.setRadius) lyr.setRadius(style.pointRadius || 5)
      })
      if (found.id) api.put(`/gis/layers/${found.id}/style`, { style }).catch(() => {})
    }
    setLayerStyles(prev => ({ ...prev, [name]: style }))
  }, [])

  const fmt = n => n == null ? '—' : Number(n).toLocaleString('id-ID')

  return (
    <div className="page-enter" style={{ display:'flex', flexDirection:'column', gap:12,
      height:'calc(100vh - 82px)' }}>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide flex items-center gap-2"
            style={{ color:'var(--c-text)' }}>
            <Map size={22} style={{ color:'var(--c-accent)' }}/> WebGIS PUHH
          </h1>
          <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
            Peta sebaran pohon berdasarkan status: inventarisasi, pengukuran, LHP, penjualan
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-secondary btn-sm" onClick={() => setShowImportSHP(true)}>
            <Layers size={13}/> Upload SHP
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setShowImportXLS(true)}>
            <FileSpreadsheet size={13}/> Import Koordinat
          </button>
          <button className="btn btn-secondary btn-sm" onClick={loadData} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>
          </button>
        </div>
      </div>

      {/* Map + Sidebar */}
      <div style={{ flex:1, display:'flex', gap:12, minHeight:0, overflow:'hidden' }}>

        {/* Sidebar */}
        <div className="card flex flex-col gap-4" style={{ width:250, flexShrink:0, overflowY:'auto', padding:14 }}>

          {/* Filter blok */}
          <div>
            <div className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color:'var(--c-text2)' }}>
              Filter Blok
            </div>
            <select className="input w-full text-xs" value={blokFilter}
              onChange={e => setBlokFilter(e.target.value)}>
              <option value="">Semua Blok</option>
              {blokList.map(b => (
                <option key={b.kode_blok} value={b.kode_blok}>{b.nama_blok}</option>
              ))}
            </select>
          </div>

          {/* Summary */}
          {summary && (
            <div className="space-y-1.5">
              <div className="text-xs font-bold uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
                Ringkasan
              </div>
              {[
                { key:'lhc_only', label:'LHC saja',     cfg:STATUS_CFG.lhc    },
                { key:'ukur',     label:'Sudah Diukur',  cfg:STATUS_CFG.ukur   },
                { key:'lhp',      label:'Sudah LHP',     cfg:STATUS_CFG.lhp    },
                { key:'dijual',   label:'Sudah Dijual',  cfg:STATUS_CFG.dijual },
              ].map(({ key, label, cfg }) => (
                <div key={key} className="flex items-center justify-between text-xs py-1 px-2 rounded-lg"
                  style={{ background:cfg.fill, border:`1px solid ${cfg.color}40` }}>
                  <span style={{ color:cfg.color, fontWeight:600 }}>{label}</span>
                  <span className="font-mono font-bold" style={{ color:cfg.color }}>
                    {fmt(summary[key] || 0)}
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between text-xs py-1 px-2 rounded-lg font-bold"
                style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
                <span>Total</span>
                <span className="font-mono">{fmt(summary.total || 0)}</span>
              </div>
            </div>
          )}

          {/* Legenda */}
          <div>
            <div className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color:'var(--c-text2)' }}>
              Legenda
            </div>
            <div className="space-y-1.5">
              {Object.entries(STATUS_CFG).map(([key, cfg]) => (
                <button key={key}
                  onClick={() => setVisible(v => ({ ...v, [key]: !v[key] }))}
                  className="w-full flex items-center gap-2 text-xs px-2 py-1.5 rounded-lg transition-all"
                  style={{
                    background: visible[key] ? cfg.fill : 'var(--c-surface2)',
                    border:`1px solid ${visible[key] ? cfg.color : 'var(--c-border)'}`,
                    color: visible[key] ? cfg.color : 'var(--c-text3)',
                    fontWeight:600, opacity: visible[key] ? 1 : 0.55,
                  }}>
                  <span className="w-3 h-3 rounded-full flex-shrink-0"
                    style={{ background: visible[key] ? cfg.color : 'var(--c-text3)' }}/>
                  <span className="flex-1 text-left">{cfg.label}</span>
                  {visible[key] ? <Eye size={11}/> : <EyeOff size={11}/>}
                </button>
              ))}
            </div>
          </div>

          {/* Layer SHP tambahan */}
          {customLayerNames.length > 0 && (
            <div>
              <div className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color:'var(--c-text2)' }}>
                Layer SHP
              </div>
              <div className="space-y-1.5">
                {customLayerNames.map(name => (
                  <div key={name}>
                    <div className="flex items-center gap-1">
                      <button onClick={() => toggleCustom(name)}
                        className="flex-1 flex items-center gap-2 text-xs px-2 py-1.5 rounded-lg transition-all"
                        style={{
                          background: visibleCustom[name] ? '#f3e8ff' : 'var(--c-surface2)',
                          border:`1px solid ${visibleCustom[name] ? '#7c3aed40' : 'var(--c-border)'}`,
                          color: visibleCustom[name] ? '#7c3aed' : 'var(--c-text3)',
                        }}>
                        <span className="w-2 h-2 rounded-full flex-shrink-0"
                          style={{ background: layerStyles[name]?.color || '#8b5cf6' }}/>
                        <span className="flex-1 text-left truncate">{name}</span>
                        {visibleCustom[name] ? <Eye size={11}/> : <EyeOff size={11}/>}
                      </button>
                      <button onClick={() => setSymboLayer(symboLayer === name ? null : name)}
                        title="Edit simbologi"
                        className="p-1.5 rounded-lg flex-shrink-0 transition-colors"
                        style={{
                          color: symboLayer === name ? '#8b5cf6' : 'var(--c-text3)',
                          background: symboLayer === name ? '#f3e8ff' : 'var(--c-surface2)',
                          border:'1px solid var(--c-border)',
                        }}>
                        <Palette size={11}/>
                      </button>
                      {hasRole('operator') && (
                        <button onClick={() => removeShpLayer(name)}
                          title="Hapus layer"
                          className="p-1.5 rounded-lg flex-shrink-0 transition-colors hover:opacity-80"
                          style={{ color:'var(--c-danger)', background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
                          <Trash2 size={11}/>
                        </button>
                      )}
                    </div>
                    {symboLayer === name && (
                      <SymbologyPanel
                        style={layerStyles[name] || DEFAULT_STYLE}
                        onChange={s => updateLayerStyle(name, s)}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="text-xs text-center mt-auto" style={{ color:'var(--c-text3)' }}>
            {loading ? 'Memuat…' : `${fmt(points.length)} titik ditampilkan`}
          </div>
        </div>

        {/* Peta */}
        <div style={{ flex:1, borderRadius:12, overflow:'hidden',
          border:'1px solid var(--c-border)', position:'relative', minWidth:0 }}>
          {loading && (
            <div style={{ position:'absolute', top:12, left:'50%', transform:'translateX(-50%)',
              zIndex:1000, background:'var(--c-surface)', border:'1px solid var(--c-border)',
              borderRadius:8, padding:'6px 14px', fontSize:12, color:'var(--c-text2)',
              display:'flex', alignItems:'center', gap:6 }}>
              <RefreshCw size={12} className="animate-spin"/> Memuat data…
            </div>
          )}
          {!loading && points.length === 0 && (
            <div style={{ position:'absolute', top:'50%', left:'50%',
              transform:'translate(-50%,-50%)', zIndex:1000, textAlign:'center',
              color:'var(--c-text3)', fontSize:13 }}>
              <Map size={32} className="mx-auto mb-2 opacity-30"/>
              Tidak ada titik koordinat.
              <br/>Gunakan "Import Koordinat" untuk menambahkan.
            </div>
          )}
          <div ref={mapRef} style={{ height:'100%', width:'100%' }}/>
        </div>
      </div>

      {showImportXLS && (
        <ImportKoordModal onClose={() => setShowImportXLS(false)} onSuccess={loadData}/>
      )}
      {showImportSHP && (
        <ImportSHPModal onClose={() => setShowImportSHP(false)} onLayerAdd={addShpLayer}/>
      )}
    </div>
  )
}

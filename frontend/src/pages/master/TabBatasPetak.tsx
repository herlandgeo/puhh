/**
 * Master Batas Petak (GeoJSON) untuk Monitoring Spasial.
 */
import { useState, useEffect, useRef } from 'react'
import { Trash2, RefreshCw, FileText, Upload, File, MapPin } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import type { Rec } from '../../types/data'

export function TabBatasPetak() {
  const konfirmasi = useConfirm()
  const { hasRole } = useAuth()
  const canEdit = hasRole('admin')
  const [info, setInfo] = useState<Rec | null>(null)     // {count, petak_key} | null
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [crs, setCrs] = useState('auto')     // sistem koordinat sumber
  const fileRef = useRef<HTMLInputElement>(null)

  const CRS_OPT = [
    ['auto',   'Auto-deteksi'],
    ['4326',   'Geographic (WGS84 / lat-long)'],
    ['3857',   'Web Mercator (EPSG:3857)'],
    ['utm50s', 'UTM Zona 50S (Kaltim/PPU/Kukar)'],
    ['utm50n', 'UTM Zona 50N'],
    ['utm49s', 'UTM Zona 49S'],
    ['utm49n', 'UTM Zona 49N'],
    ['utm51s', 'UTM Zona 51S'],
    ['utm51n', 'UTM Zona 51N'],
  ]

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/gis/petak-geojson')
      setInfo(data.geojson ? { count: data.count, layers: data.layers || [] } : null)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const [replace, setReplace] = useState(false)
  const [pending, setPending] = useState<File[]>([])       // File[] terpilih (belum diupload)
  const [fields, setFields]   = useState<string[]>([])        // property keys dari file
  const [petakField, setPetakField] = useState('')
  const [luasField, setLuasField]   = useState('')
  const [blokField, setBlokField]   = useState('')

  const pickFiles = async (fileList: FileList | null) => {
    const files = Array.from(fileList || [])
    if (!files.length) return
    setPending(files)
    try {
      const txt = await files[0].text()
      const gj = JSON.parse(txt.replace(/^\uFEFF/, ''))
      const f0 = (gj.features || [])[0] || {}
      const props = f0.properties || f0.attributes || {}
      const keys = Object.keys(props)
      setFields(keys)
      const low = keys.reduce((a: Record<string, string>, k: string) => (a[k.toLowerCase()] = k, a), {})
      setPetakField(['petak','no_petak','nama_petak','nama','kode_petak','label'].map(c => low[c]).find(Boolean) || keys[0] || '')
      setLuasField(['luas','luas_ha','luas_m2','area','area_ha','shape_area','shape__area','hektar','ha'].map(c => low[c]).find(Boolean) || '')
      setBlokField(['blok','blok_rkt','kode_blok','nama_blok','rkt'].map(c => low[c]).find(Boolean) || '')
    } catch { setFields([]); setPetakField(''); setLuasField(''); setBlokField('') }
  }

  const doUpload = async () => {
    if (!pending.length) return
    setUploading(true)
    try {
      const fd = new FormData()
      pending.forEach(f => fd.append('file', f))
      fd.append('crs', crs); fd.append('mode', replace ? 'replace' : 'append')
      if (petakField) fd.append('petak_key', petakField)
      if (luasField)  fd.append('luas_key', luasField)
      if (blokField)  fd.append('blok_key', blokField)
      const { data } = await api.post('/gis/petak-geojson', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      toast.success(`${data.added} petak dari ${pending.length} berkas · total ${data.count} (nama: ${data.petak_key || '?'}${data.luas_key ? `, luas: ${data.luas_key}` : ''})`)
      if (data.reprojected && data.reprojected !== 'wgs84')
        toast(`Koordinat ${data.reprojected} → dikonversi ke WGS84`, { icon: '🗺️' })
      setPending([]); setFields([]); load()
    } catch (e) { tampilGalat(e, 'Gagal upload GeoJSON') }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const hapus = async () => {
    if (!await konfirmasi({ title: 'Hapus semua batas petak',
        message: 'Hapus SELURUH batas petak GeoJSON? Tindakan ini tidak bisa dibatalkan.',
        confirmText: 'Ya, hapus semua' })) return
    try { await api.delete('/gis/petak-geojson'); toast.success('Semua batas petak dihapus'); load() } catch {}
  }
  const hapusLayer = async (lid: Rec, name: string) => {
    if (!await konfirmasi({ title: 'Hapus berkas',
        message: `Hapus berkas "${name}"?`, confirmText: 'Ya, hapus' })) return
    try { await api.delete(`/gis/petak-geojson/${lid}`); toast.success('Berkas dihapus'); load() } catch {}
  }

  return (
    <div className="card p-5 max-w-2xl">
      <div className="flex items-center gap-2 mb-1">
        <MapPin size={16} style={{ color: 'var(--c-accent)' }} />
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Batas Petak (GeoJSON)</span>
      </div>
      <p className="text-xs mb-4" style={{ color: 'var(--c-text2)' }}>
        Unggah berkas <b>.geojson / .json</b> (FeatureCollection poligon petak). Dipakai di <b>Monitoring Spasial</b> untuk peta
        monitoring realisasi Pengukuran / LHP / Penjualan per petak. Properti nama petak dideteksi otomatis
        (petak / no_petak / nama). Nilai properti harus cocok dengan kode petak di data (mis. B01, AAB42).
      </p>

      {loading ? <div className="text-sm py-2" style={{ color:'var(--c-text2)' }}>Memuat…</div> : info ? (
        <div className="rounded-lg p-3 mb-3" style={{ background: 'var(--c-success-bg)', border: '1px solid var(--c-success)' }}>
          <div className="text-sm font-semibold" style={{ color: 'var(--c-success)' }}>✓ Batas petak termuat</div>
          <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>
            <b>{info.count}</b> petak dari <b>{info.layers?.length || 0}</b> berkas (terpisah)
          </div>

          {info.layers?.length > 0 && (
            <div className="mt-2 space-y-2">
              {info.layers.map((lyr: Rec) => (
                <div key={lyr.id} className="rounded-lg p-2" style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--c-text)' }}>
                      <FileText size={13} /> {lyr.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono" style={{ color: 'var(--c-text3)' }}>{lyr.count} petak</span>
                      {canEdit && <button onClick={() => hapusLayer(lyr.id, lyr.name)} title="Hapus berkas ini"
                        className="p-1 rounded" style={{ color: 'var(--c-danger)' }}><Trash2 size={12} /></button>}
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(lyr.fields || []).map((k: string) => {
                      const isNama = k === lyr.petak_key, isLuas = k === lyr.luas_key
                      return (
                        <span key={k} className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                          style={{
                            background: isNama ? 'var(--c-accent3)' : isLuas ? 'var(--c-blue3)' : 'var(--c-surface3)',
                            color: isNama ? 'var(--c-accent)' : isLuas ? 'var(--c-blue)' : 'var(--c-text2)',
                            border: `1px solid ${isNama ? 'var(--c-accent)' : isLuas ? 'var(--c-blue)' : 'var(--c-border)'}`,
                          }}>
                          {k}{isNama ? ' (nama)' : isLuas ? ' (luas)' : ''}
                        </span>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg p-3 mb-3 text-xs" style={{ background: 'var(--c-surface2)', border: '1px dashed var(--c-border)', color: 'var(--c-text2)' }}>
          Belum ada batas petak. Unggah berkas GeoJSON untuk mengaktifkan peta monitoring.
        </div>
      )}

      {canEdit && (
        <>
          <div className="mb-3">
            <label className="label">Sistem Koordinat Sumber</label>
            <select className="input" style={{ maxWidth: 340 }} value={crs} onChange={e => setCrs(e.target.value)}>
              {CRS_OPT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <p className="text-xs mt-1" style={{ color: 'var(--c-text3)' }}>
              Pilih sesuai proyeksi berkas ArcGIS Anda. Kaltim umumnya <b>UTM 50S</b>. Bila ragu, coba <b>Auto</b> lalu cek posisi di peta.
            </p>
          </div>
          <div className="flex gap-2 items-center flex-wrap">
            <input ref={fileRef} type="file" multiple accept=".geojson,.json,application/geo+json,application/json"
              className="hidden" onChange={e => pickFiles(e.target.files)} />
            <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
              <Upload size={13} /> Pilih Berkas (bisa banyak)
            </button>
            {info && <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--c-text2)' }}>
              <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />
              Ganti semua (hapus lama)
            </label>}
            {info && <button className="btn btn-secondary btn-sm" onClick={hapus}><Trash2 size={13} /> Hapus Semua</button>}
          </div>

          {pending.length > 0 && (
            <div className="mt-3 rounded-lg p-3" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              <div className="text-xs font-semibold mb-2" style={{ color: 'var(--c-text)' }}>
                {pending.length} berkas dipilih: <span style={{ color: 'var(--c-text2)' }}>{pending.map(f => f.name).join(', ')}</span>
              </div>
              {fields.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="label">Field Nama Petak *</label>
                    <select className="input" value={petakField} onChange={e => setPetakField(e.target.value)}>
                      {fields.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">Field Luas (opsional)</label>
                    <select className="input" value={luasField} onChange={e => setLuasField(e.target.value)}>
                      <option value="">— Tidak ada —</option>
                      {fields.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">Field Blok (opsional, untuk filter)</label>
                    <select className="input" value={blokField} onChange={e => setBlokField(e.target.value)}>
                      <option value="">— Tidak ada —</option>
                      {fields.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                </div>
              ) : (
                <p className="text-xs" style={{ color: 'var(--c-warn)' }}>Tak bisa baca properti berkas (field akan dideteksi otomatis di server).</p>
              )}
              <div className="flex gap-2 mt-3">
                <button className="btn btn-primary btn-sm" disabled={uploading} onClick={doUpload}>
                  {uploading ? <><RefreshCw size={13} className="animate-spin" /> Mengupload…</> : <><Upload size={13} /> Upload {pending.length} File</>}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => { setPending([]); setFields([]); if (fileRef.current) fileRef.current.value = '' }}>Batal</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

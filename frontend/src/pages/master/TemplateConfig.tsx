/**
 * Template Laporan - konfigurasi isi laporan.
 */
import { useState, useEffect } from 'react'
import { RefreshCw, CheckCircle, Save, ChevronDown, ChevronRight } from 'lucide-react'
import api from '../../utils/api'
import type { Rec } from '../../types/data'

export function TabTemplateConfig() {
  const [grouped, setGrouped]   = useState<Rec>({})
  const [values, setValues]     = useState<Rec>({})
  const [loading, setLoading]   = useState(true)
  const [saving, setSaving]     = useState(false)
  const [openGroups, setOpenGroups] = useState<Rec>({})
  const [saved, setSaved]       = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const {data} = await api.get('/template/config')
      setGrouped(data.grouped)
      const v: Rec = {}
      data.flat.forEach((r: Rec) => { v[r.kunci] = r.nilai || '' })
      setValues(v)
      const og: Rec = {}
      Object.keys(data.grouped).forEach(g => { og[g] = true })
      setOpenGroups(og)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.put('/template/config', values)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch {} finally { setSaving(false) }
  }

  const toggleGroup = (g: string) => setOpenGroups(o => ({...o, [g]: !o[g]}))

  const grupColor: Record<string, string> = {
    'Perusahaan':    'var(--c-accent)',
    'Penandatangan': 'var(--t-ungu-kuat)',
    'Format':        'var(--c-warn)',
    'Template Email':'var(--t-cyan-kuat)',
  }

  // Tampilkan hanya grup non-email di tab ini
  const visibleGrouped = Object.fromEntries(
    Object.entries(grouped).filter(([g]) => g !== 'Template Email')
  )

  if (loading) return <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat konfigurasi…</div>

  return (
    <div className="space-y-4">
      <div className="card p-4" style={{ borderLeft:'3px solid var(--c-accent)' }}>
        <p className="text-xs" style={{ color:'var(--c-text2)' }}>
          Konfigurasi ini digunakan oleh sistem saat generate laporan (LMKB, BAP, Rekap).
          Perubahan akan langsung berlaku pada laporan yang di-generate berikutnya.
          Template email dikelola di tab <strong>Template Email</strong>.
        </p>
      </div>

      {Object.entries(visibleGrouped as Record<string, Rec[]>).map(([grup, items]) => (
        <div key={grup} className="card overflow-hidden">
          <button
            onClick={() => toggleGroup(grup)}
            className="w-full flex items-center justify-between px-4 py-3"
            style={{ background:'var(--c-surface2)', borderBottom: openGroups[grup] ? '1px solid var(--c-border)' : 'none' }}>
            <span className="font-semibold text-sm flex items-center gap-2">
              <span style={{
                display:'inline-block', width:3, height:14, borderRadius:2,
                background: grupColor[grup] || 'var(--c-accent)',
              }}/>
              {grup}
              <span className="text-xs font-normal" style={{ color:'var(--c-text2)' }}>
                ({items.length} item)
              </span>
            </span>
            {openGroups[grup]
              ? <ChevronDown size={14} style={{ color:'var(--c-text2)' }}/>
              : <ChevronRight size={14} style={{ color:'var(--c-text2)' }}/>
            }
          </button>

          {openGroups[grup] && (
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              {items.map(item => (
                <div key={item.kunci} className={item.tipe === 'textarea' ? 'md:col-span-2' : ''}>
                  <label className="label">{item.label}</label>
                  {item.tipe === 'textarea' ? (
                    <textarea
                      rows={3}
                      className="input resize-none"
                      value={values[item.kunci] || ''}
                      onChange={e => setValues(v => ({...v, [item.kunci]: e.target.value}))}
                      placeholder={`Masukkan ${item.label.toLowerCase()}…`}
                    />
                  ) : (
                    <input
                      className="input"
                      value={values[item.kunci] || ''}
                      onChange={e => setValues(v => ({...v, [item.kunci]: e.target.value}))}
                      placeholder={`Masukkan ${item.label.toLowerCase()}…`}
                    />
                  )}
                  <p className="text-xs mt-0.5 font-mono" style={{ color:'var(--c-text2)', opacity:0.6 }}>{item.kunci}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}

      <div className="flex items-center justify-between pt-2">
        {saved && (
          <span className="flex items-center gap-1.5 text-sm" style={{ color:'var(--c-success)' }}>
            <CheckCircle size={14}/> Konfigurasi berhasil disimpan
          </span>
        )}
        {!saved && <span/>}
        <button
          onClick={handleSave}
          disabled={saving}
          className="btn btn-primary flex items-center gap-2">
          {saving
            ? <><RefreshCw size={14} className="animate-spin"/> Menyimpan…</>
            : <><Save size={14}/> Simpan Konfigurasi</>
          }
        </button>
      </div>
    </div>
  )
}

// ── KONFIGURASI EMAIL (SMTP) ─────────────────────────────

/**
 * Template isi email per jenis laporan.
 */
import { useState, useEffect, type CSSProperties } from 'react'
import { RefreshCw, CheckCircle, Save } from 'lucide-react'
import api from '../../utils/api'
import { FormCard } from './shared'
import type { Rec } from '../../types/data'

const JENIS_EMAIL_INFO: Record<string, { label: string; color: string; vars: string }> = {
  lmkb:         { label:'LMKB', color:'#15803d', vars:'{bulan} {tahun} {tpk}' },
  bap:          { label:'BAP',  color:'#1d4ed8', vars:'{nomor} {tanggal} {pembeli} {jumlah_batang}' },
  rekap:        { label:'Rekap Penjualan', color:'#854d0e', vars:'{tgl_dari} {tgl_ke} {pembeli}' },
  rekap_skshhk: { label:'Rekap SKSHHK', color:'var(--t-ungu-kuat)', vars:'{no_skshhk} {pembeli} {total_vol}' },
}
export function TabEmailTemplate() {
  const [grouped, setGrouped] = useState<Rec>({})
  const [values, setValues]   = useState<Rec>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [saved, setSaved]     = useState(false)
  const [preview, setPreview] = useState<Rec | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const {data} = await api.get('/template/config')
      const emailItems = data.grouped['Template Email'] || []
      setGrouped({'Template Email': emailItems})
      const v: Rec = {}
      emailItems.forEach((r: Rec) => { v[r.kunci] = r.nilai || '' })
      setValues(v)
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

  const jenisGroups = {
    lmkb:         ['email_subj_lmkb', 'email_body_lmkb'],
    bap:          ['email_subj_bap', 'email_body_bap'],
    rekap:        ['email_subj_rekap', 'email_body_rekap'],
    rekap_skshhk: ['email_subj_rekap_skshhk', 'email_body_rekap_skshhk'],
    footer:       ['email_footer'],
  }

  const allItems = grouped['Template Email'] || []
  const byKey: Rec = {}
  allItems.forEach((r: Rec) => { byKey[r.kunci] = r })

  if (loading) return <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat template email…</div>

  return (
    <div className="space-y-4">
      <div className="card p-4" style={{ borderLeft:'3px solid var(--t-cyan-kuat)' }}>
        <p className="text-xs" style={{ color:'var(--c-text2)' }}>
          Atur subject dan body email untuk setiap jenis laporan yang dikirim.
          Variabel dalam kurung kurawal <code className="px-1 rounded" style={{ background:'var(--c-surface2)' }}>{'{ }'}</code> akan diganti otomatis oleh sistem saat email dikirim.
        </p>
      </div>

      {/* Per-jenis laporan */}
      {Object.entries(jenisGroups).filter(([jn]) => jn !== 'footer').map(([jenis, keys]) => {
        const info = JENIS_EMAIL_INFO[jenis]
        if (!info) return null
        return (
          <div key={jenis} className="card overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between"
              style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)' }}>
              <span className="font-semibold text-sm flex items-center gap-2">
                <span style={{ display:'inline-block', width:10, height:10, borderRadius:'50%', background: info.color }}/>
                {info.label}
              </span>
              <span className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                Variabel: <span style={{ color: info.color }}>{info.vars}</span>
              </span>
            </div>
            <div className="p-4 space-y-3">
              {keys.map(kunci => {
                const item = byKey[kunci]
                if (!item) return null
                return (
                  <div key={kunci}>
                    <label className="label">{item.label}</label>
                    {item.tipe === 'textarea' ? (
                      <textarea rows={4} className="input resize-y font-mono text-xs"
                        value={values[kunci] || ''}
                        onChange={e => setValues(v => ({...v, [kunci]: e.target.value}))}/>
                    ) : (
                      <input className="input font-mono text-xs"
                        value={values[kunci] || ''}
                        onChange={e => setValues(v => ({...v, [kunci]: e.target.value}))}/>
                    )}
                  </div>
                )
              })}
            </div>
            {/* Preview button untuk body */}
            {values[keys[1]] && (
              <div className="px-4 pb-3 flex gap-2">
                <button onClick={() => setPreview({ label: info.label, html: values[keys[1]] })}
                  className="btn btn-secondary btn-sm text-xs">
                  Pratinjau Body Email
                </button>
              </div>
            )}
          </div>
        )
      })}

      {/* Footer email */}
      {byKey['email_footer'] && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-semibold text-sm"
            style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)' }}>
            Footer Email (berlaku untuk semua jenis)
          </div>
          <div className="p-4">
            <textarea rows={3} className="input resize-y font-mono text-xs w-full"
              value={values['email_footer'] || ''}
              onChange={e => setValues(v => ({...v, email_footer: e.target.value}))}/>
          </div>
        </div>
      )}

      {/* Save */}
      <div className="flex items-center justify-between pt-2">
        {saved
          ? <span className="flex items-center gap-1.5 text-sm" style={{ color:'var(--c-success)' }}><CheckCircle size={14}/>Template berhasil disimpan</span>
          : <span/>
        }
        <button onClick={handleSave} disabled={saving} className="btn btn-primary flex items-center gap-2">
          {saving ? <><RefreshCw size={14} className="animate-spin"/>Menyimpan…</> : <><Save size={14}/>Simpan Semua Template</>}
        </button>
      </div>

      {/* Preview Modal */}
      {preview && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background:'rgba(0,0,0,0.5)' }}
          onClick={() => setPreview(null)}>
          <div className="card p-6 max-w-lg w-full mx-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold">Pratinjau - {preview.label}</h3>
              <button onClick={() => setPreview(null)} className="text-xs" style={{ color:'var(--c-text2)' }}>✕ Tutup</button>
            </div>
            {/* sandbox kosong: HTML templat tak bisa menjalankan skrip atau membaca sesi aplikasi */}
            <iframe title={`Pratinjau ${preview.label}`} sandbox="" srcDoc={preview.html}
              className="w-full rounded" style={{ height: 320, border:'1px solid var(--c-border)', background:'#fff' }}/>
            <p className="text-xs mt-3" style={{ color:'var(--c-text2)' }}>
              Variabel {'{ }'} akan diganti dengan nilai aktual saat email dikirim.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

// ── FormCard helper ──────────────────────────────────────

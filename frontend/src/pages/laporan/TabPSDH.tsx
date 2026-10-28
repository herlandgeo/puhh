/**
 * PSDH/DR - hitungan PNBP per jenis & sortimen (wajib pemerintah).
 */
import { useState, useEffect } from 'react'
import { Receipt, RefreshCw } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtRp, fmtTgl } from '../../utils/fmt'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { useAuth } from '../../hooks/useAuth'

import type { Rec } from '../../types/data'
export function TabPSDH() {
  const { hasRole } = useAuth()
  const [mode,    setMode]    = useState('lhp')   // 'lhp' (produksi) | 'skshhk' (penjualan)
  const [data,    setData]    = useState<Rec | null>(null)
  const [lhp,     setLhp]     = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter,  setFilter]  = useState({ status: '' })
  const [lhpModal, setLhpModal] = useState<boolean | string | null>(null)  // null | true | no_lhp string

  const load = async () => {
    setLoading(true)
    try {
      if (mode === 'skshhk') {
        const { data } = await api.get('/laporan/psdh', { params: filter })
        setData(data)
      } else {
        const { data } = await api.get('/laporan/psdh/lhp-list')
        setLhp(data)
      }
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [mode, filter])

  // Baris LHP terfilter status (client-side).
  const lhpRows = (lhp || []).filter((r: Rec) =>
    !filter.status || (filter.status === 'Belum'
      ? (r.status_psdh === 'Belum' || r.status_dr === 'Belum')
      : (r.status_psdh === 'Bayar' && r.status_dr === 'Bayar')))
  const lhpSum = lhpRows.reduce((a: Rec, r: Rec) => ({
    vol: a.vol + (r.volume_m3 || 0), psdh: a.psdh + (r.estimasi_psdh || 0),
    dr: a.dr + (r.estimasi_dr || 0),
    belum: a.belum + (r.status_psdh === 'Belum' ? 1 : 0),
  }), { vol: 0, psdh: 0, dr: 0, belum: 0 })
  const lhpUnverified = (lhp || []).some((r: Rec) => r.tarif_lengkap === false)

  const isLhp = mode === 'lhp'
  const sum = isLhp
    ? { belum: lhpSum.belum, total_volume: lhpSum.vol, estimasi_psdh: lhpSum.psdh, estimasi_dr: lhpSum.dr }
    : data?.summary
  const unverified = isLhp
    ? (lhpUnverified ? ['- sebagian jenis/sortimen'] : [])
    : (data?.summary?.tarif_unverified_kelompok || [])

  return (
    <div className="space-y-4">
      {/* Mode: per LHP (produksi) atau per SKSHHK (penjualan) */}
      <div className="flex gap-1 p-1 rounded-xl w-fit" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {[['lhp','Per No. LHP (Produksi)'],['skshhk','Per SKSHHK (Penjualan)']].map(([k,l]) => (
          <button key={k} onClick={() => setMode(k)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all"
            style={{ background: mode===k?'var(--c-surface)':'transparent',
                     color: mode===k?'var(--c-accent)':'var(--c-text2)',
                     boxShadow: mode===k?'var(--shadow-sm)':'none' }}>{l}</button>
        ))}
      </div>

      {/* Summary */}
      {sum && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            ['Belum Bayar',    sum.belum_bayar ?? sum.belum,   true],
            ['Total Volume',   fmtVol(sum.total_volume)+' m³', false],
            ['Est. PSDH',      fmtRp(sum.estimasi_psdh), false],
            ['Est. DR',        fmtRp(sum.estimasi_dr), false],
          ].map(([l,v,warn]) => (
            <div key={l} className={`card p-3 ${warn?'border-amber-500/40':''}`}>
              <div className="text-[10px] uppercase tracking-widest text-[var(--c-text2)]">{l}</div>
              <div className={`font-display font-bold text-lg mt-0.5 ${warn?'text-amber-400':''}`}>{v}</div>
            </div>
          ))}
        </div>
      )}

      {/* Peringatan tarif belum terverifikasi */}
      {unverified.length > 0 && (
        <div className="card p-3 border-amber-500/50 bg-amber-500/10 flex items-start gap-2">
          <span className="text-amber-400 text-lg leading-none">⚠</span>
          <div className="text-xs text-amber-300">
            <b>Tarif PSDH/DR belum terverifikasi</b> ({unverified.join(', ')}). Estimasi pakai
            tarif fallback - <b>jangan dipakai untuk pembayaran PNBP</b> sebelum tarif resmi
            diisi di <b>Master → Tarif PSDH/DR</b>.
          </div>
        </div>
      )}

      {/* Filter */}
      <div className="card p-3 flex gap-3 items-center">
        <label className="label mb-0">Status:</label>
        {['','Belum','Bayar'].map(s => (
          <button key={s}
            className={`btn btn-sm ${filter.status===s?'btn-primary':'btn-secondary'}`}
            onClick={() => setFilter(f=>({...f, status:s}))}>
            {s||'Semua'}
          </button>
        ))}
        <div className="ml-auto flex gap-2">
          {hasRole('operator') && (
            <button className="btn btn-primary btn-sm" onClick={() => setLhpModal(true)}>
              <Receipt size={13}/> Input per LHP
            </button>
          )}
          <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat
          </button>
        </div>
      </div>

      {/* Tabel - per LHP */}
      {isLhp ? (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>No. LHP</th><th>Tanggal</th><th className="num">Batang</th>
                  <th className="num">Vol (m³)</th><th className="num">Est. PSDH (Rp)</th>
                  <th className="num">Est. DR (Rp)</th><th>PSDH</th><th>DR</th>
                  {hasRole('operator') && <th className="ctr">Input</th>}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={9} className="text-center py-10"><div className="flex justify-center"><Spinner/></div></td></tr>
                ) : !lhpRows.length ? (
                  <tr><td colSpan={9}><EmptyState/></td></tr>
                ) : lhpRows.map((r: Rec,i: number) => (
                  <tr key={i}>
                    <td className="font-mono text-xs max-w-64 truncate" title={r.no_lhp}>
                      {r.no_lhp}
                      {r.tarif_lengkap === false && <span className="ml-1 text-amber-400" title="Sebagian jenis/sortimen pakai tarif fallback">*</span>}
                    </td>
                    <td className="text-xs">{fmtTgl(r.tanggal_lhp)}</td>
                    <td className="num font-mono text-xs">{r.batang}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh)}</td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr)}</td>
                    <td><span className={`badge ${r.status_psdh==='Bayar'?'badge-green':'badge-red'}`}>{r.status_psdh}</span></td>
                    <td><span className={`badge ${r.status_dr==='Bayar'?'badge-green':'badge-red'}`}>{r.status_dr}</span></td>
                    {hasRole('operator') && (
                      <td className="ctr">
                        <button className="btn btn-secondary btn-sm p-1.5" onClick={() => setLhpModal(r.no_lhp)}>
                          <Receipt size={12}/>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      <div className="card overflow-hidden">
        <div className="px-4 py-2 text-[11px] flex items-center gap-1.5"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
          <Receipt size={12}/> Status PSDH/DR di sini <b>otomatis</b> mengikuti pembayaran per No. LHP (batang yang sama). Input dilakukan di mode <b>Per No. LHP</b>.
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. SKSHHK</th>
                <th>Tanggal</th>
                <th>Pembeli</th>
                <th>Kel.</th>
                <th className="num">Vol (m³)</th>
                <th className="num">Est. PSDH (Rp)</th>
                <th className="num">Est. DR (Rp)</th>
                <th>PSDH</th>
                <th>DR</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} className="text-center py-10"><div className="flex justify-center"><Spinner/></div></td></tr>
              ) : !data?.rows?.length ? (
                <tr><td colSpan={9}><EmptyState/></td></tr>
              ) : data.rows.map((r: Rec,i: number) => (
                <tr key={i}>
                  <td className="font-mono text-xs">{r.no_skshhk}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_skshhk)}</td>
                  <td className="text-sm max-w-36 truncate">{r.pembeli}</td>
                  <td><span className={`badge ${r.kelompok_jenis==='Meranti'?'badge-green':'badge-amber'}`}>
                    {r.kelompok_jenis==='RC'?'RC':'Mer'}
                  </span></td>
                  <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                  <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh_idr)}</td>
                  <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr_idr)}</td>
                  <td>
                    <span className={`badge ${r.status_psdh==='Bayar'?'badge-green':'badge-red'}`}>
                      {r.status_psdh}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${r.status_dr==='Bayar'?'badge-green':'badge-red'}`}>
                      {r.status_dr}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {lhpModal && <InputLHPModal
                  initialLhp={typeof lhpModal === 'string' ? lhpModal : ''}
                  onClose={()=>setLhpModal(null)} onSaved={()=>{setLhpModal(null);load()}} />}
    </div>
  )
}
function InputLHPModal({ onClose, onSaved, initialLhp = '' }: { onClose: () => void; onSaved: () => void; initialLhp?: string }) {
  const [lhpList, setLhpList] = useState<Rec[]>([])
  const [noLhp,   setNoLhp]   = useState('')
  const [detail,  setDetail]  = useState<Rec | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [saving,  setSaving]  = useState(false)
  const [form, setForm] = useState({
    kode_billing_psdh:'', ntpn_psdh:'', tanggal_psdh:'',
    kode_billing_dr:'',   ntpn_dr:'',   tanggal_dr:'',
  })

  useEffect(() => {
    api.get('/laporan/psdh/lhp-list').then(r => setLhpList(r.data)).catch(() => {})
    if (initialLhp) pickLhp(initialLhp)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pickLhp = async (no: string) => {
    setNoLhp(no); setDetail(null)
    if (!no) return
    setLoadingDetail(true)
    try {
      const { data } = await api.get('/laporan/psdh/lhp-detail', { params: { no_lhp: no } })
      setDetail(data)
      const b = data.billing || {}
      setForm({
        kode_billing_psdh: b.kode_billing_psdh || '', ntpn_psdh: b.ntpn_psdh || '',
        tanggal_psdh: b.tanggal_psdh ? String(b.tanggal_psdh).slice(0,10) : '',
        kode_billing_dr: b.kode_billing_dr || '', ntpn_dr: b.ntpn_dr || '',
        tanggal_dr: b.tanggal_dr ? String(b.tanggal_dr).slice(0,10) : '',
      })
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memuat detail LHP') }
    finally { setLoadingDetail(false) }
  }

  const handleSave = async () => {
    if (!noLhp) return toast.error('Pilih No. LHP dulu')
    setSaving(true)
    try {
      const { data } = await api.post('/laporan/psdh/input-lhp', { no_lhp: noLhp, ...form })
      toast.success(`PSDH/DR tersimpan untuk ${data.updated} batang LHP`)
      onSaved()
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal simpan') }
    finally { setSaving(false) }
  }

  const s = detail?.summary
  return (
    <Modal open title="Input PSDH/DR per No. LHP" onClose={onClose} width="max-w-5xl">
      <div className="space-y-3">
        <Field label="No. LHP *">
          <select className="input font-mono text-sm" value={noLhp} onChange={e => pickLhp(e.target.value)}>
            <option value="">- Pilih No. LHP - (data batang, volume & estimasi ditarik otomatis)</option>
            {lhpList.map(l => (
              <option key={l.no_lhp} value={l.no_lhp}>
                {l.no_lhp} · {l.batang} btg · {fmtVol(l.volume_m3)} m³ · PSDH {l.status_psdh}
              </option>
            ))}
          </select>
        </Field>

        {loadingDetail && <div className="flex justify-center py-4"><Spinner/></div>}

        {detail && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Kiri - rekap estimasi (scroll internal bila grup banyak) */}
            <div className="space-y-2">
              <div className="border border-[var(--c-border)] rounded overflow-hidden">
                <div className="overflow-y-auto max-h-[32vh] overflow-x-auto">
                  <table className="tbl">
                    <thead className="sticky top-0" style={{ background:'var(--c-surface2)' }}>
                      <tr>
                        <th>Jenis</th><th>Srt</th><th className="num">Btg</th>
                        <th className="num">Vol (m³)</th><th className="num">Est. PSDH</th><th className="num">Est. DR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.rows.map((r: Rec,i: number) => (
                        <tr key={i}>
                          <td className="text-xs">
                            {r.jenis}
                            {r.tarif_source !== 'master' && (
                              <span className="ml-1 text-amber-400" title="Tarif master belum diisi utk jenis/sortimen ini - pakai estimasi fallback">*</span>
                            )}
                          </td>
                          <td className="text-xs font-mono">{r.sortimen}</td>
                          <td className="num font-mono text-xs">{r.jumlah_batang}</td>
                          <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                          <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh_idr)}</td>
                          <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr_idr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <table className="tbl">
                  <tbody>
                    <tr className="font-bold" style={{ background:'var(--c-surface2)' }}>
                      <td className="text-xs">TOTAL · {s.jumlah_batang} btg</td>
                      <td className="num font-mono text-xs">{fmtVol(s.total_volume)} m³</td>
                      <td className="num font-mono text-xs">{fmtRp(s.estimasi_psdh)}</td>
                      <td className="num font-mono text-xs">{fmtRp(s.estimasi_dr)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {detail.rows.some((r: Rec) => r.tarif_source !== 'master') && (
                <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/40 rounded p-2">
                  ⚠ Baris bertanda <b>*</b> memakai tarif fallback - tarif master (Master → Tarif PSDH/DR)
                  belum diisi utk jenis × sortimen × tahun tsb. Isi master agar estimasi pakai tarif resmi.
                </div>
              )}
              {s.tarif_unverified_kelompok?.length > 0 && (
                <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/40 rounded p-2">
                  ⚠ Tarif belum terverifikasi utk: {s.tarif_unverified_kelompok.join(', ')} - estimasi pakai fallback.
                </div>
              )}
            </div>

            {/* Kanan - form billing PSDH + DR (kompak, 3 field sebaris) */}
            <div className="space-y-2">
              <div>
                <div className="text-xs font-semibold text-green-400 mb-1 uppercase tracking-wider">PSDH</div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Kode Billing">
                    <input className="input font-mono text-xs" value={form.kode_billing_psdh}
                      onChange={e=>setForm(f=>({...f,kode_billing_psdh:e.target.value}))} />
                  </Field>
                  <Field label="NTPN">
                    <input className="input font-mono text-xs" value={form.ntpn_psdh}
                      onChange={e=>setForm(f=>({...f,ntpn_psdh:e.target.value}))} />
                  </Field>
                  <Field label="Tanggal Bayar">
                    <input type="date" className="input text-xs" value={form.tanggal_psdh}
                      onChange={e=>setForm(f=>({...f,tanggal_psdh:e.target.value}))} />
                  </Field>
                </div>
              </div>
              <div className="border-t border-[var(--c-border)] pt-2">
                <div className="text-xs font-semibold text-amber-400 mb-1 uppercase tracking-wider">Dana Reboisasi (DR)</div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Kode Billing">
                    <input className="input font-mono text-xs" value={form.kode_billing_dr}
                      onChange={e=>setForm(f=>({...f,kode_billing_dr:e.target.value}))} />
                  </Field>
                  <Field label="NTPN">
                    <input className="input font-mono text-xs" value={form.ntpn_dr}
                      onChange={e=>setForm(f=>({...f,ntpn_dr:e.target.value}))} />
                  </Field>
                  <Field label="Tanggal Bayar">
                    <input type="date" className="input text-xs" value={form.tanggal_dr}
                      onChange={e=>setForm(f=>({...f,tanggal_dr:e.target.value}))} />
                  </Field>
                </div>
              </div>
              <div className="text-[11px] text-[var(--c-text2)]">
                Billing/NTPN tersimpan ke semua batang LHP ini.
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1 border-t border-[var(--c-border)]">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving || !detail}>
            {saving ? <><Spinner size={14}/> Menyimpan…</> : 'Simpan PSDH/DR'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
function InputPSDHModal({ no_skshhk, onClose, onSaved }: { no_skshhk: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    no_skshhk,
    kode_billing_psdh:'', ntpn_psdh:'', tanggal_psdh:'',
    kode_billing_dr:'',   ntpn_dr:'',   tanggal_dr:'',
    nomor_elhp:'',
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post('/laporan/psdh/input', form)
      toast.success('Data PSDH/DR berhasil disimpan')
      onSaved()
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal simpan') }
    finally { setSaving(false) }
  }

  return (
    <Modal open title={`Input PSDH/DR - ${no_skshhk}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="text-xs text-[var(--c-text2)] bg-forest-900/50 p-3 rounded border border-[var(--c-border)]">
          Masukkan nomor billing dan NTPN dari SIPNBP/SIMPONI.
        </div>
        <Field label="No. eLHP">
          <input className="input font-mono text-sm" placeholder="001/ITCIKU/LHP-KBS/2024"
            value={form.nomor_elhp} onChange={e=>setForm(f=>({...f,nomor_elhp:e.target.value}))} />
        </Field>
        <div className="border-t border-[var(--c-border)] pt-3">
          <div className="text-xs font-semibold text-green-400 mb-2 uppercase tracking-wider">PSDH</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Kode Billing PSDH">
              <input className="input font-mono text-xs" value={form.kode_billing_psdh}
                onChange={e=>setForm(f=>({...f,kode_billing_psdh:e.target.value}))} />
            </Field>
            <Field label="NTPN PSDH">
              <input className="input font-mono text-xs" value={form.ntpn_psdh}
                onChange={e=>setForm(f=>({...f,ntpn_psdh:e.target.value}))} />
            </Field>
            <Field label="Tanggal Bayar PSDH">
              <input type="date" className="input" value={form.tanggal_psdh}
                onChange={e=>setForm(f=>({...f,tanggal_psdh:e.target.value}))} />
            </Field>
          </div>
        </div>
        <div className="border-t border-[var(--c-border)] pt-3">
          <div className="text-xs font-semibold text-amber-400 mb-2 uppercase tracking-wider">Dana Reboisasi (DR)</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Kode Billing DR">
              <input className="input font-mono text-xs" value={form.kode_billing_dr}
                onChange={e=>setForm(f=>({...f,kode_billing_dr:e.target.value}))} />
            </Field>
            <Field label="NTPN DR">
              <input className="input font-mono text-xs" value={form.ntpn_dr}
                onChange={e=>setForm(f=>({...f,ntpn_dr:e.target.value}))} />
            </Field>
            <Field label="Tanggal Bayar DR">
              <input type="date" className="input" value={form.tanggal_dr}
                onChange={e=>setForm(f=>({...f,tanggal_dr:e.target.value}))} />
            </Field>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? <><Spinner size={14}/> Menyimpan…</> : 'Simpan PSDH/DR'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ════════════════════════════════════════════════════════
// TAB KIRIM EMAIL
// ════════════════════════════════════════════════════════

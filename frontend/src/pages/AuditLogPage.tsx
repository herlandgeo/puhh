/**
 * AuditLogPage.jsx - Riwayat perubahan data (admin+)
 */
import { useState, useEffect, type CSSProperties, type FormEvent } from 'react'
import {
  ClipboardList, Search, RefreshCw, ChevronLeft, ChevronRight,
  Plus, Pencil, Trash2, Eye, X, Download, Activity, type LucideIcon } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { fmtInt, fmtTglSlashJam } from '../utils/fmt'
import { usePitaHalaman } from '../components/PitaPerintah'
import KpiStrip from '../components/KpiStrip'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import TabelAtribut, { Halaman } from '../components/TabelAtribut'

import type { Rec } from '../types/data'
import { usePopupTutup } from '../hooks/usePopupTutup'
const AKSI_STYLE: Record<string, { bg: string; color: string; border: string; icon: LucideIcon; label: string }> = {
  INSERT: { bg:'rgba(0,200,117,0.10)',  color:'#00c875', border:'rgba(0,200,117,0.25)',  icon: Plus,   label:'Insert' },
  UPDATE: { bg:'rgba(59,142,246,0.10)', color:'#60aaff', border:'rgba(59,142,246,0.25)', icon: Pencil, label:'Update' },
  DELETE: { bg:'rgba(255,69,112,0.10)', color:'#ff4570', border:'rgba(255,69,112,0.25)', icon: Trash2, label:'Delete' },
}

function AksiBadge({ aksi }: { aksi: string }) {
  const s = AKSI_STYLE[aksi] || AKSI_STYLE.UPDATE
  const Icon = s.icon
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold"
      style={{ background:s.bg, color:s.color, border:`1px solid ${s.border}` }}>
      <Icon size={11}/> {s.label}
    </span>
  )
}

function DetailModal({ entry, onClose }: { entry: Rec; onClose: () => void }) {
  usePopupTutup(onClose)
  if (!entry) return null
  const lama = entry.data_lama
  const baru = entry.data_baru

  const allKeys = [...new Set([
    ...(lama ? Object.keys(lama) : []),
    ...(baru ? Object.keys(baru) : []),
  ])].sort()

  const isDiff = (k: string) => {
    const a = lama?.[k]
    const b = baru?.[k]
    return JSON.stringify(a) !== JSON.stringify(b)
  }

  const fmt = (v: any) => v == null ? <span style={{ color:'var(--c-text3)' }}>-</span>
                  : typeof v === 'object' ? JSON.stringify(v)
                  : String(v)

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={onClose}/>
      <div className="relative card w-full max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-5 py-3"
          style={{ borderBottom:'1px solid var(--c-border)' }}>
          <div>
            <h3 className="font-display font-bold text-base" style={{ color:'var(--c-text)' }}>
              Audit #{entry.id}
            </h3>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
              {entry.tabel} · {entry.record_id || '-'} ·{' '}
              <AksiBadge aksi={entry.aksi}/>
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-[var(--c-surface2)]">
            <X size={16}/>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <div style={{ color:'var(--c-text3)' }}>User</div>
              <div className="font-medium">{entry.user_nama || '-'} <span className="font-mono" style={{ color:'var(--c-text2)' }}>({entry.username || '-'})</span></div>
            </div>
            <div>
              <div style={{ color:'var(--c-text3)' }}>Waktu</div>
              <div className="font-mono">{new Date(entry.created_at).toLocaleString('id-ID')}</div>
            </div>
            <div>
              <div style={{ color:'var(--c-text3)' }}>IP Address</div>
              <div className="font-mono">{entry.ip_address || '-'}</div>
            </div>
            <div>
              <div style={{ color:'var(--c-text3)' }}>Record ID</div>
              <div className="font-mono">{entry.record_id || '-'}</div>
            </div>
          </div>

          {allKeys.length > 0 && (
            <div>
              <h4 className="font-display font-bold text-xs uppercase tracking-wide mb-2" style={{ color:'var(--c-accent)' }}>
                Perubahan Data
              </h4>
              <div className="card overflow-hidden">
                <table className="tbl text-xs">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Sebelum</th>
                      <th>Sesudah</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allKeys.map(k => {
                      const diff = isDiff(k)
                      return (
                        <tr key={k} style={diff ? { background:'rgba(255,179,0,0.07)' } : {}}>
                          <td className="font-mono font-semibold">{k}</td>
                          <td className="font-mono" style={{ color: diff ? 'var(--c-danger)' : 'var(--c-text2)' }}>
                            {fmt(lama?.[k])}
                          </td>
                          <td className="font-mono" style={{ color: diff ? 'var(--c-success)' : 'var(--c-text2)' }}>
                            {fmt(baru?.[k])}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function AuditLogPage() {
  const [rows, setRows]       = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage]       = useState(1)
  const [pagination, setPagination] = useState({ total:0, total_pages:1 })
  const [tables, setTables]   = useState<Rec[]>([])
  const [detail, setDetail]   = useState<Rec | null>(null)
  const [stats, setStats]     = useState<Rec | null>(null)
  const [exporting, setExporting] = useState(false)

  const [filters, setFilters] = useState({
    q:'', tabel:'', aksi:'', tgl_dari:'', tgl_sampai:'', per_page:50,
  })
  const [inputQ, setInputQ] = useState('')

  const load = async (pg = page) => {
    setLoading(true)
    try {
      const params: Rec = { page: pg, ...filters }
      Object.keys(params).forEach(k => { if (!params[k]) delete params[k] })
      const { data } = await api.get('/audit', { params })
      setRows(data.data)
      setPagination({ total: data.total, total_pages: data.total_pages })
      setPage(data.page)
    } catch {} finally { setLoading(false) }
  }

  useEffect(() => {
    api.get('/audit/tables').then(r => setTables(r.data)).catch(() => {})
    api.get('/audit/stats').then(r => setStats(r.data)).catch(() => {})
  }, [])
  useEffect(() => { load(1) }, [filters])

  const applySearch = (e: FormEvent) => { e.preventDefault(); setFilters(f => ({ ...f, q: inputQ })) }
  const resetFilter = () => {
    setFilters({ q:'', tabel:'', aksi:'', tgl_dari:'', tgl_sampai:'', per_page:50 })
    setInputQ('')
  }

  const loadDetail = async (id: string) => {
    try {
      const { data } = await api.get(`/audit/${id}`)
      setDetail(data)
    } catch {}
  }

  const exportExcel = async () => {
    setExporting(true)
    try {
      const params: Rec = { ...filters }
      Object.keys(params).forEach(k => { if (!params[k]) delete params[k] })
      const res = await api.get('/audit/export', { params, responseType:'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a'); a.href = url
      a.download = `PUHH_Audit_Log_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click(); URL.revokeObjectURL(url)
      toast.success('Ekspor berhasil')
    } catch { toast.error('Gagal export') } finally { setExporting(false) }
  }

  usePitaHalaman([
    { label: 'Data',
      utama: { ikon: Download, teks: exporting ? 'Mengekspor…' : 'Ekspor\nExcel', aksi: exportExcel, nonaktif: exporting },
      kecil: [
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: () => load(page) },
        { ikon: X, teks: 'Bersihkan penyaring', aksi: resetFilter },
      ] },
  ], [exporting, page, filters])

  usePanelSamping(
    <>
      <GrupPanel label="Pencarian">
        <form onSubmit={applySearch} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <input aria-label="Pencarian" className="input" placeholder="Record ID / tabel…" value={inputQ} onChange={e => setInputQ(e.target.value)}/>
          <button type="submit" className="btn btn-primary btn-sm"><Search size={13}/> Cari</button>
        </form>
      </GrupPanel>
      <GrupPanel label="Penyaring" aktif={[filters.tabel, filters.aksi, filters.tgl_dari, filters.tgl_sampai].filter(Boolean).length}>
        <select aria-label="Tabel" className="input" value={filters.tabel}
          onChange={e => setFilters(f => ({ ...f, tabel: e.target.value }))}>
          <option value="">Semua tabel</option>
          {tables.map(t => <option key={t.tabel} value={t.tabel}>{t.tabel} ({t.jumlah})</option>)}
        </select>
        <select aria-label="Aksi" className="input" value={filters.aksi}
          onChange={e => setFilters(f => ({ ...f, aksi: e.target.value }))}>
          <option value="">Semua aksi</option>
          <option value="INSERT">Insert</option>
          <option value="UPDATE">Update</option>
          <option value="DELETE">Delete</option>
        </select>
        <label className="pf-label">Dari</label>
        <input aria-label="Dari tanggal" type="date" className="input" value={filters.tgl_dari}
          onChange={e => setFilters(f => ({ ...f, tgl_dari: e.target.value }))}/>
        <label className="pf-label">Sampai</label>
        <input aria-label="Sampai tanggal" type="date" className="input" value={filters.tgl_sampai}
          onChange={e => setFilters(f => ({ ...f, tgl_sampai: e.target.value }))}/>
      </GrupPanel>
      {stats && (
        <GrupPanel label="Ringkasan">
          <RingkasPanel label="Hari ini" nilai={fmtInt(stats.hari_ini)} />
          <RingkasPanel label="7 hari" nilai={fmtInt(stats.minggu_ini)} />
          <RingkasPanel label="Total insert" nilai={fmtInt(stats.total_insert)} />
          <RingkasPanel label="Total update" nilai={fmtInt(stats.total_update)} />
          <RingkasPanel label="Total delete" nilai={fmtInt(stats.total_delete)} tebal />
        </GrupPanel>
      )}
    </>,
    [inputQ, filters, tables, stats])

  useStatusHalaman(`${fmtInt(pagination.total)} log · halaman ${page} dari ${pagination.total_pages}`, [pagination, page])

  const kolom = [
    { kunci: 'id', label: 'ID', lebar: 70, num: true },
    { kunci: 'created_at', label: 'Waktu', lebar: 140, format: (v: any) => fmtTglSlashJam(v) },
    { kunci: 'user_nama', label: 'User', lebar: 150 },
    { kunci: 'username', label: 'Username', lebar: 110 },
    { kunci: 'tabel', label: 'Tabel', lebar: 150 },
    { kunci: 'record_id', label: 'Record', lebar: 130 },
    { kunci: 'aksi', label: 'Aksi', lebar: 80, render: (r: Rec) => <AksiBadge aksi={r.aksi}/> },
    { kunci: 'ip_address', label: 'IP', lebar: 120 },
    { kunci: 'detail', label: 'Detail', lebar: 60, urut: false, salin: false, tengah: true, nilai: () => '',
      render: (r: Rec) => (
        <button onClick={e => { e.stopPropagation(); loadDetail(r.id) }} title="Lihat detail" className="ta-alat"><Eye size={12}/></button>
      ) },
  ]

  return (
    <div className="page-enter space-y-3">
      <KpiStrip items={[
        { label: 'Hari Ini', ikon: Activity, warna: '#0d7a6e', nilai: fmtInt(stats?.hari_ini || 0) },
        { label: '7 Hari', warna: '#1a6fc4', nilai: fmtInt(stats?.minggu_ini || 0) },
        { label: 'Total Insert', warna: '#16a34a', nilai: fmtInt(stats?.total_insert || 0) },
        { label: 'Total Update', warna: '#1e40af', nilai: fmtInt(stats?.total_update || 0) },
        { label: 'Total Delete', warna: '#dc2626', nilai: fmtInt(stats?.total_delete || 0) },
      ]} />
      <TabelAtribut
        chip={[
          { label: 'Cari', nilai: filters.q, hapus: () => { setInputQ(''); setFilters(f => ({ ...f, q: '' })) } },
          { label: 'Tabel', nilai: filters.tabel, hapus: () => setFilters(f => ({ ...f, tabel: '' })) },
          { label: 'Aksi', nilai: filters.aksi, hapus: () => setFilters(f => ({ ...f, aksi: '' })) },
          { label: 'Tanggal', nilai: (filters.tgl_dari || filters.tgl_sampai) && `${filters.tgl_dari || '…'} s/d ${filters.tgl_sampai || '…'}`,
            hapus: () => setFilters(f => ({ ...f, tgl_dari: '', tgl_sampai: '' })) },
        ]} bersihkan={resetFilter}
       
        judul="Audit log — riwayat perubahan data"
        kolom={kolom} baris={rows} kunciBaris="id"
        memuat={loading} kosong="Tidak ada log"
        nomorAwal={(page - 1) * filters.per_page}
        onKlikGanda={r => loadDetail(r.id)}
        kaki={<Halaman hal={page} jumlahHal={pagination.total_pages} total={pagination.total} onHal={p => load(p)} />}
      />

      <DetailModal entry={detail!} onClose={() => setDetail(null)}/>
    </div>
  )
}

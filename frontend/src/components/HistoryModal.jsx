/**
 * HistoryModal.jsx — Generic audit history modal
 * Usage: <HistoryModal tabel="t_lhp_batang" recordId={id_kayu} label="ID K1" onClose={...} />
 */
import { useEffect, useState } from 'react'
import { RefreshCw, ChevronDown, ChevronRight } from 'lucide-react'
import api from '../utils/api'
import toast from 'react-hot-toast'
import { Modal } from './Spinner'

const AKSI_STYLE = {
  INSERT: { label: 'Dibuat',     bg: '#dcfce7', color: '#15803d', border: '#86efac' },
  UPDATE: { label: 'Diperbarui', bg: '#dbeafe', color: '#1d4ed8', border: '#93c5fd' },
  DELETE: { label: 'Dihapus',    bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5' },
}

function fmtVal(v) {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function HistoryEntry({ log }) {
  const [open, setOpen] = useState(false)
  const st = AKSI_STYLE[log.aksi] || AKSI_STYLE.UPDATE

  const ts = log.created_at
    ? new Date(log.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : '—'

  const changes = []
  if (log.aksi === 'UPDATE' && log.data_lama && log.data_baru) {
    const lama = typeof log.data_lama === 'string' ? JSON.parse(log.data_lama) : log.data_lama
    const baru = typeof log.data_baru === 'string' ? JSON.parse(log.data_baru) : log.data_baru
    const keys = new Set([...Object.keys(lama), ...Object.keys(baru)])
    for (const k of keys) {
      if (['created_at', 'updated_at', 'id'].includes(k)) continue
      const vL = lama[k] ?? null
      const vB = baru[k] ?? null
      if (fmtVal(vL) !== fmtVal(vB)) {
        changes.push({ field: k, lama: vL, baru: vB })
      }
    }
  }

  const canExpand = changes.length > 0 ||
    (log.aksi === 'INSERT' && log.data_baru) ||
    (log.aksi === 'DELETE' && log.data_lama)

  const summaryData = log.aksi === 'INSERT' ? log.data_baru :
                      log.aksi === 'DELETE' ? log.data_lama : null

  return (
    <div className="rounded border" style={{ borderColor: st.border, background: st.bg + '44' }}>
      <div className="flex items-center gap-2 px-3 py-2 cursor-pointer select-none"
        onClick={() => canExpand && setOpen(o => !o)}>
        <span className="text-xs font-bold px-2 py-0.5 rounded"
          style={{ background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>
          {st.label}
        </span>
        <span className="text-xs font-medium flex-1" style={{ color: 'var(--c-text)' }}>
          {log.user_nama || log.username || 'Sistem'}
        </span>
        <span className="text-xs font-mono" style={{ color: 'var(--c-text2)' }}>{ts}</span>
        {canExpand && (
          <span style={{ color: 'var(--c-text2)' }}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
        )}
      </div>

      {open && (
        <div className="border-t px-3 py-2 space-y-1 text-xs" style={{ borderColor: st.border }}>
          {log.aksi === 'UPDATE' && changes.map(c => (
            <div key={c.field} className="grid gap-1"
              style={{ gridTemplateColumns: '140px 1fr 16px 1fr' }}>
              <span className="font-medium truncate" style={{ color: 'var(--c-text2)' }}>{c.field}</span>
              <span className="font-mono line-through truncate" style={{ color: '#dc2626' }}>{fmtVal(c.lama)}</span>
              <span className="text-center" style={{ color: 'var(--c-text2)' }}>→</span>
              <span className="font-mono font-bold truncate" style={{ color: '#16a34a' }}>{fmtVal(c.baru)}</span>
            </div>
          ))}
          {summaryData && (
            <div className="space-y-1">
              {Object.entries(typeof summaryData === 'string' ? JSON.parse(summaryData) : summaryData)
                .filter(([k]) => !['created_at','updated_at'].includes(k))
                .map(([k, v]) => (
                  <div key={k} className="grid gap-1" style={{ gridTemplateColumns: '140px 1fr' }}>
                    <span className="font-medium" style={{ color: 'var(--c-text2)' }}>{k}</span>
                    <span className="font-mono truncate" style={{ color: 'var(--c-text)' }}>{fmtVal(v)}</span>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function HistoryModal({ tabel, recordId, label, onClose }) {
  const [logs, setLogs]       = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/audit', { params: { tabel, record_id: String(recordId), per_page: 200 } })
      .then(r => setLogs(r.data?.data || []))
      .catch(() => toast.error('Gagal memuat riwayat'))
      .finally(() => setLoading(false))
  }, [tabel, recordId])

  return (
    <Modal open onClose={onClose} title={`Riwayat — ${label || recordId}`}>
      <div className="p-4 space-y-2" style={{ minWidth: 500, maxHeight: '70vh', overflowY: 'auto' }}>
        {loading ? (
          <div className="text-center py-8">
            <RefreshCw size={20} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }} />
          </div>
        ) : !logs.length ? (
          <p className="text-center text-xs py-6" style={{ color: 'var(--c-text2)' }}>
            Belum ada riwayat untuk record ini.
          </p>
        ) : (
          <>
            <p className="text-xs mb-3" style={{ color: 'var(--c-text2)' }}>
              {logs.length} entri · Klik baris UPDATE untuk detail perubahan.
            </p>
            {logs.map(log => <HistoryEntry key={log.id} log={log} />)}
          </>
        )}
      </div>
    </Modal>
  )
}

/**
 * HistoryModal.tsx - Generic audit history modal
 * Usage: <HistoryModal tabel="t_lhp_batang" recordId={id_kayu} label="ID K1" onClose={...} />
 */
import { useEffect, useState } from 'react'
import { RefreshCw, ChevronDown, ChevronRight } from 'lucide-react'
import api from '../utils/api'
import toast from 'react-hot-toast'
import { Modal } from './Spinner'

import Spinner from '../components/Spinner'
type Aksi = 'INSERT' | 'UPDATE' | 'DELETE'
interface EntriRiwayat {
  id: number | string
  aksi: Aksi
  waktu?: string
  oleh?: string
  perubahan?: { kolom: string; lama: unknown; baru: unknown }[]
  data_lama?: Record<string, unknown> | string | null
}

const AKSI_STYLE: Record<Aksi, { label: string; bg: string; color: string; border: string }> = {
  INSERT: { label: 'Dibuat',     bg: 'var(--t-hijau-bg2)', color: 'var(--t-hijau-tx2)', border: 'var(--t-hijau-garis)' },
  UPDATE: { label: 'Diperbarui', bg: 'var(--t-biru-bg2)', color: 'var(--t-biru-tx2)', border: 'var(--t-biru-garis)' },
  DELETE: { label: 'Dihapus',    bg: 'var(--t-merah-bg2)', color: 'var(--t-merah-tx)', border: 'var(--t-merah-garis)' },
}

// nama kolom basis data → istilah yang dipakai sehari-hari di layar
const LABEL_KOLOM: Record<string, string> = {
  volume_m3: 'Volume (m³)', volume_jual: 'Volume jual (m³)', no_skshhk: 'No. SKSHHK',
  no_dkb: 'No. DKB', no_lhp: 'No. LHP', id_barcode: 'ID Barcode', no_pohon: 'No. pohon',
  kode_blok: 'Blok RKT', petak: 'Petak', kelompok_jenis: 'Kelompok jenis',
  kelompok_diameter: 'Kelompok diameter', diameter_rata_cm: 'Diameter rata-rata (cm)',
  diameter_pangkal_cm: 'Diameter pangkal (cm)', diameter_ujung_cm: 'Diameter ujung (cm)',
  panjang_m: 'Panjang (m)', status_baris: 'Status baris', tanggal_skshhk: 'Tanggal SKSHHK',
  kode_tpn: 'TPn', tujuan_skshhk: 'Tujuan SKSHHK', pihak_pertama: 'Pihak pertama',
  pihak_kedua: 'Pihak kedua', keterangan: 'Keterangan', jenis: 'Jenis kayu',
}
const labelKolom = (k: string) => LABEL_KOLOM[k] || String(k).replace(/_/g, ' ')

function fmtVal(v: unknown): string {
  if (v === null || v === undefined) return '-'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function HistoryEntry({ log }: { log: EntriRiwayat }) {
  const [open, setOpen] = useState(false)
  const st = AKSI_STYLE[log.aksi] || AKSI_STYLE.UPDATE

  const ts = log.waktu
    ? new Date(log.waktu).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : '-'

  const changes = (log.perubahan || []).map(p => ({ field: p.kolom, lama: p.lama, baru: p.baru }))

  const canExpand = changes.length > 0 || (log.aksi === 'DELETE' && log.data_lama)

  // Untuk penghapusan, nilai terakhir dokumen ditampilkan utuh.
  const summaryData = log.aksi === 'DELETE' ? log.data_lama : null

  return (
    <div className="rounded border" style={{ borderColor: st.border, background:`color-mix(in srgb, ${st.bg} 27%, transparent)` }}>
      <div className="flex items-center gap-2 px-3 py-2 cursor-pointer select-none"
        onClick={() => canExpand && setOpen(o => !o)}>
        <span className="text-xs font-bold px-2 py-0.5 rounded"
          style={{ background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>
          {st.label}
        </span>
        <span className="text-xs font-medium flex-1" style={{ color: 'var(--c-text)' }}>
          {log.oleh && log.oleh !== '—' ? log.oleh : 'Sistem'}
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
              <span className="font-medium truncate" style={{ color: 'var(--c-text2)' }}>{labelKolom(c.field)}</span>
              <span className="font-mono line-through truncate" style={{ color: 'var(--c-danger)' }}>{fmtVal(c.lama)}</span>
              <span className="text-center" style={{ color: 'var(--c-text2)' }}>→</span>
              <span className="font-mono font-bold truncate" style={{ color: 'var(--c-success)' }}>{fmtVal(c.baru)}</span>
            </div>
          ))}
          {summaryData && (
            <div className="space-y-1">
              {Object.entries(typeof summaryData === 'string' ? JSON.parse(summaryData) : summaryData)
                .filter(([k]) => !['created_at','updated_at'].includes(k))
                .map(([k, v]) => (
                  <div key={k} className="grid gap-1" style={{ gridTemplateColumns: '140px 1fr' }}>
                    <span className="font-medium" style={{ color: 'var(--c-text2)' }}>{labelKolom(k)}</span>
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

export default function HistoryModal({ tabel, recordId, label, onClose }: {
  tabel: string
  recordId: string | number
  label?: string
  onClose: () => void
}) {
  const [logs, setLogs]       = useState<EntriRiwayat[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Perbandingan nilai lama/baru dihitung di backend supaya kolom teknis
    // (updated_at dan sejenisnya) tersaring sama di semua layar.
    api.get('/audit/riwayat', { params: { tabel, record_id: String(recordId) } })
      .then(r => setLogs(r.data?.riwayat || []))
      .catch(() => toast.error('Gagal memuat riwayat'))
      .finally(() => setLoading(false))
  }, [tabel, recordId])

  return (
    <Modal open onClose={onClose} title={`Riwayat - ${label || recordId}`}>
      <div className="p-4 space-y-2" style={{ minWidth: 500, maxHeight: '70vh', overflowY: 'auto' }}>
        {loading ? (
          <div className="text-center py-8">
            <Spinner size={28} className="ld-tengah" />
          </div>
        ) : !logs.length ? (
          <p className="text-center text-xs py-6" style={{ color: 'var(--c-text2)' }}>
            Belum ada perubahan tercatat untuk data ini.<br/>
            Pencatatan nilai sebelum–sesudah berlaku sejak 8 Oktober 2026.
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

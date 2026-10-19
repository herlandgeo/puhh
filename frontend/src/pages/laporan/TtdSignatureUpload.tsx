/**
 * Unggah gambar tanda tangan, dipakai Rekap Penjualan & Rekap Bulanan.
 */
import { useState, useEffect, type ChangeEvent } from 'react'
import { Trash2, Upload } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import Spinner from '../../components/Spinner'

export function TtdSignatureUpload() {
  const [sigUrl,  setSigUrl]  = useState('')
  const [sigBusy, setSigBusy] = useState(false)
  useEffect(() => {
    api.get('/admin/rekap-ttd-signature').then(r => setSigUrl(r.data?.url || '')).catch(() => {})
  }, [])
  const uploadSig = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return
    setSigBusy(true)
    try {
      const fd = new FormData(); fd.append('file', file)
      const { data } = await api.post('/admin/rekap-ttd-signature', fd)
      setSigUrl(data.url || ''); toast.success('Gambar tanda tangan tersimpan')
    } catch { toast.error('Gagal upload tanda tangan') }
    finally { setSigBusy(false); e.target.value = '' }
  }
  const removeSig = async () => {
    setSigBusy(true)
    try { await api.delete('/admin/rekap-ttd-signature'); setSigUrl(''); toast.success('Gambar tanda tangan dihapus') }
    catch { toast.error('Gagal hapus') }
    finally { setSigBusy(false) }
  }
  return (
    <div className="flex items-center gap-3 pt-2 border-t border-[var(--c-border)]">
      <span className="label mb-0">Gambar Tanda Tangan (ditempel di laporan):</span>
      {sigUrl
        ? <img src={sigUrl} alt="ttd" style={{ height: 40 }}
               className="border border-[var(--c-border)] rounded bg-white p-1" />
        : <span className="text-xs text-[var(--c-text2)] italic">belum ada</span>}
      <label className="btn btn-secondary btn-sm cursor-pointer">
        {sigBusy ? <Spinner size={14}/> : <Upload size={13}/>} Upload
        <input type="file" accept="image/*" className="hidden" onChange={uploadSig} disabled={sigBusy} />
      </label>
      {sigUrl && (
        <button className="btn btn-secondary btn-sm" onClick={removeSig} disabled={sigBusy}>
          <Trash2 size={13}/> Hapus
        </button>
      )}
    </div>
  )
}

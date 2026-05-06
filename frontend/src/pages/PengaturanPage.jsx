import { useState } from 'react'
import { Download, Database, Shield } from 'lucide-react'
import api from '../utils/api'
import toast from 'react-hot-toast'
import Spinner from '../components/Spinner'
import { useAuth } from '../hooks/useAuth.jsx'

export default function PengaturanPage() {
  const { hasRole } = useAuth()
  const [backupLoading, setBackupLoading] = useState(false)

  const handleBackup = async () => {
    setBackupLoading(true)
    try {
      const resp = await api.get('/admin/backup', { responseType: 'blob' })
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const url   = URL.createObjectURL(resp.data)
      const a     = document.createElement('a')
      a.href      = url
      a.download  = `backup_sipuhh_${today}.zip`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Backup berhasil diunduh')
    } catch {
      toast.error('Gagal membuat backup')
    } finally {
      setBackupLoading(false)
    }
  }

  return (
    <div className="page-enter space-y-4">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-wide">PENGATURAN</h1>
        <p className="text-xs text-[var(--c-text2)]">Konfigurasi sistem &amp; utilitas admin</p>
      </div>

      {/* Backup Data */}
      <div className="card p-4 space-y-3">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Database size={15} className="text-amber-400" />
          Backup Data
        </div>
        <p className="text-xs text-[var(--c-text2)] leading-relaxed">
          Export seluruh data database ke file ZIP berisi CSV per tabel, file SQLite (.db), dan SQL dump.
          File ini dapat digunakan untuk keperluan arsip atau pemulihan data.
        </p>

        {hasRole('admin') ? (
          <button
            className="btn btn-primary btn-sm gap-2"
            onClick={handleBackup}
            disabled={backupLoading}
          >
            {backupLoading
              ? <><Spinner size={13}/> Membuat backup…</>
              : <><Download size={13}/> Download Backup</>}
          </button>
        ) : (
          <div className="flex items-center gap-2 text-xs text-[var(--c-text3)]">
            <Shield size={13}/> Fitur ini hanya tersedia untuk Admin ke atas.
          </div>
        )}
      </div>
    </div>
  )
}

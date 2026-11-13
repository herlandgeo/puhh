import { useState, useEffect } from 'react'
import { Download, Database, Shield, Github, Save, RefreshCw, Blocks } from 'lucide-react'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../hooks/useAuth'

// Versi aplikasi & pembanding semver: satu sumber dengan banner pembaruan.
import { CURRENT_VERSION, normalizeRepo, isNewer } from '../hooks/useUpdateCheck'

import Spinner from '../components/Spinner'
import PengaturanAsisten from '../components/PengaturanAsisten'
export default function PengaturanPage() {
  const { hasRole } = useAuth()
  const [backupLoading,   setBackupLoading]   = useState(false)
  const [githubRepo,      setGithubRepo]      = useState('')
  const [githubToken,     setGithubToken]     = useState('')
  const [githubLoading,   setGithubLoading]   = useState(false)
  const [githubSaving,    setGithubSaving]    = useState(false)
  const [checkingUpdate,  setCheckingUpdate]  = useState(false)

  useEffect(() => {
    if (!hasRole('admin')) return
    setGithubLoading(true)
    api.get('/admin/config/github', { silent: true })
      .then(r => {
        setGithubRepo(r.data?.github_repo   || '')
        setGithubToken(r.data?.github_token || '')
      })
      .catch(() => {})
      .finally(() => setGithubLoading(false))
  }, [])

  const handleSaveGithub = async () => {
    const repo = normalizeRepo(githubRepo)
    setGithubSaving(true)
    try {
      await api.post('/admin/config/github', { github_repo: repo, github_token: githubToken })
      setGithubRepo(repo)
      localStorage.removeItem('sipuhh_update_cache')
      toast.success('GitHub config disimpan')
    } catch {
      toast.error('Gagal menyimpan')
    } finally {
      setGithubSaving(false)
    }
  }

  const handleCheckUpdate = async () => {
    const repo = normalizeRepo(githubRepo)
    if (!repo) { toast.error('Isi repo GitHub dulu (format: owner/repo)'); return }
    setCheckingUpdate(true)
    try {
      const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
      if (githubToken.trim()) headers['Authorization'] = `Bearer ${githubToken.trim()}`

      // Cek dulu apakah repo bisa diakses
      const repoResp = await fetch(`https://api.github.com/repos/${repo}`, { headers })
      if (repoResp.status === 404) {
        toast.error(`Repo "${repo}" tidak ditemukan atau private (perlu token)`, { duration: 7000 })
        return
      }
      if (repoResp.status === 401) {
        toast.error('Token GitHub tidak valid atau kadaluarsa', { duration: 5000 })
        return
      }
      if (repoResp.status === 403) {
        toast.error('GitHub API rate limit atau akses ditolak - coba lagi nanti', { duration: 5000 })
        return
      }

      // Cek releases
      const relResp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers })
      if (relResp.status === 404) {
        toast.error(`Repo "${repo}" ditemukan tapi belum ada release yang dipublish`, { duration: 7000 })
        return
      }
      if (!relResp.ok) {
        toast.error(`GitHub API error: HTTP ${relResp.status}`)
        return
      }

      const release = await relResp.json()
      const latestTag = release.tag_name || ''
      if (!latestTag) { toast.error('Release tidak memiliki tag version'); return }

      if (isNewer(latestTag, CURRENT_VERSION)) {
        localStorage.removeItem('sipuhh_update_cache')
        localStorage.removeItem('sipuhh_update_dismissed')
        toast.success(`Update tersedia: ${latestTag} - banner muncul setelah reload`, { duration: 4000 })
        setTimeout(() => window.location.reload(), 2500)
      } else {
        toast.success(`Sudah versi terbaru - GitHub: ${latestTag} | App: v${CURRENT_VERSION}`, { duration: 5000 })
      }
    } catch (e) {
      toast.error(`Gagal cek update: ${e.message}`)
    } finally {
      setCheckingUpdate(false)
    }
  }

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

      {/* Asisten AI & plugin (superadmin) */}
      {hasRole('superadmin') && <PengaturanAsisten />}

      {/* Plugin aplikasi kini dikelola di menu Plugin → Kelola plugin */}
      {hasRole('superadmin') && (
        <div className="card p-3 flex items-center gap-2 text-xs">
          <Blocks size={15} style={{ color: 'var(--c-accent)' }} />
          <span>Plugin Aplikasi (pasang, perbarui, copot, izin user) sekarang ada di menu <b>Plugin</b>.</span>
          <div className="flex-1" />
          <Link to="/plugin?tab=kelola" className="btn btn-secondary btn-sm">Buka Kelola plugin</Link>
        </div>
      )}

      {/* GitHub Release Update Check */}
      {hasRole('admin') && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Github size={15} className="text-slate-400" />
            Update Otomatis - GitHub Releases
          </div>
          <p className="text-xs text-[var(--c-text2)] leading-relaxed">
            Isi dengan nama repo GitHub (format: <code className="bg-[var(--c-surface2)] px-1 rounded">owner/repo</code>).
            Aplikasi akan mengecek release terbaru setiap 24 jam dan menampilkan notifikasi jika ada versi baru.
          </p>
          {githubLoading ? (
            <div className="flex items-center gap-2 text-xs text-[var(--c-text3)]">
              <Spinner size={12}/> Memuat…
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <input
                  className="input text-sm flex-1"
                  placeholder="owner/repo atau https://github.com/owner/repo"
                  value={githubRepo}
                  onChange={e => setGithubRepo(e.target.value)}
                />
                <button
                  className="btn btn-primary btn-sm gap-1.5"
                  onClick={handleSaveGithub}
                  disabled={githubSaving}
                >
                  {githubSaving ? <Spinner size={12}/> : <Save size={12}/>}
                  Simpan
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  className="input text-sm flex-1 font-mono text-xs"
                  placeholder="GitHub Personal Access Token (untuk repo private)"
                  type="password"
                  value={githubToken}
                  onChange={e => setGithubToken(e.target.value)}
                />
                <button
                  className="btn btn-secondary btn-sm gap-1.5"
                  onClick={handleCheckUpdate}
                  disabled={checkingUpdate || !githubRepo.trim()}
                >
                  {checkingUpdate ? <Spinner size={12}/> : <RefreshCw size={12}/>}
                  Cek Sekarang
                </button>
              </div>
              <p className="text-xs text-[var(--c-text3)]">
                Token diperlukan jika repo private. Buat di GitHub → Settings → Developer settings → Personal access tokens → read:packages scope.
              </p>
            </>
          )}
        </div>
      )}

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
              : <><Download size={13}/> Unduh Backup</>}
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
